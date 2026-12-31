using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Security.AccessControl;
using System.Security.Principal;
internal static class Program {
 const int ReadControl=0x00020000, Dacl=0x4;
 static readonly HashSet<string> Allowed=new(StringComparer.OrdinalIgnoreCase){"WinDefend","MpsSvc","EventLog","Schedule","WdNisSvc"};
 static readonly JsonSerializerOptions JsonOptions=new(){PropertyNamingPolicy=JsonNamingPolicy.CamelCase,PropertyNameCaseInsensitive=true};
 sealed record Request(string RequestId,string Operation,string ServiceName);
 sealed record Response(string RequestId,bool Ok,string? ServiceName=null,string? Sddl=null,string? Error=null);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetNamedPipeClientProcessId(IntPtr pipe,out uint pid);
 [DllImport("advapi32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr OpenSCManager(string? machine,string? database,uint access);
 [DllImport("advapi32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr OpenService(IntPtr scm,string name,uint access);
 [DllImport("advapi32.dll",SetLastError=true)] static extern bool QueryServiceObjectSecurity(IntPtr service,int info,byte[]? descriptor,uint size,out uint needed);
 [DllImport("advapi32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool ConvertSecurityDescriptorToStringSecurityDescriptor(IntPtr descriptor,uint revision,uint info,out IntPtr sddl,out uint length);
 [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr LocalFree(IntPtr memory);
 [DllImport("advapi32.dll",SetLastError=true)] static extern bool CloseServiceHandle(IntPtr handle);
 static string Arg(string[] a,string n){int i=Array.IndexOf(a,n);if(i<0||i+1>=a.Length)throw new ArgumentException();return a[i+1];}
 static int Main(string[] a){try{if(!OperatingSystem.IsWindows())return 20;string pipe=Arg(a,"--pipe");uint pid=uint.Parse(Arg(a,"--parent-pid"));string userSid=Arg(a,"--user-sid");_ = new SecurityIdentifier(userSid);if(pipe.Length is <20 or >100||pipe.Any(c=>!char.IsAsciiLetterOrDigit(c)&&c!='-'))return 21;return Run(pipe,pid,userSid).GetAwaiter().GetResult();}catch(Exception error){Console.Error.WriteLine(error.GetType().Name+":"+error.Message);return 22;}}
 static async Task<int> Run(string name,uint parentPid,string userSid){
  var security=new PipeSecurity();security.SetAccessRuleProtection(true,false);
  security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(userSid),PipeAccessRights.ReadWrite,AccessControlType.Allow));
  security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.LocalSystemSid,null),PipeAccessRights.FullControl,AccessControlType.Allow));
  security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid,null),PipeAccessRights.FullControl,AccessControlType.Allow));
  using var pipe=NamedPipeServerStreamAcl.Create(name,PipeDirection.InOut,1,PipeTransmissionMode.Byte,PipeOptions.Asynchronous,8192,8192,security,HandleInheritability.None,(PipeAccessRights)0);
  using var startup=new CancellationTokenSource(TimeSpan.FromSeconds(45));await pipe.WaitForConnectionAsync(startup.Token);
  if(!GetNamedPipeClientProcessId(pipe.SafePipeHandle.DangerousGetHandle(),out uint pid)||pid!=parentPid)return 23;
  using var reader=new StreamReader(pipe,leaveOpen:true);using var writer=new StreamWriter(pipe,leaveOpen:true){AutoFlush=true};var seen=new HashSet<string>(StringComparer.Ordinal);
  while(pipe.IsConnected){string? line;try{line=await reader.ReadLineAsync().WaitAsync(TimeSpan.FromMinutes(5));}catch(TimeoutException){break;}if(line is null)break;if(line.Length>8192)return 24;
   Request? q;try{q=JsonSerializer.Deserialize<Request>(line,JsonOptions);}catch{return 25;}
   if(q is null||string.IsNullOrWhiteSpace(q.RequestId)||q.RequestId.Length>80||!seen.Add(q.RequestId)||seen.Count>256)return 26;
   Response response;if(q.Operation!="get_service_security_descriptor")response=new(q.RequestId,false,Error:"operation_not_allowed");
   else if(!Allowed.Contains(q.ServiceName))response=new(q.RequestId,false,Error:"service_not_allowed");
   else{try{response=new(q.RequestId,true,q.ServiceName,QuerySddl(q.ServiceName));}catch(Exception e){response=new(q.RequestId,false,Error:e.Message);}}
   await writer.WriteLineAsync(JsonSerializer.Serialize(response,JsonOptions));
  }return 0;
 }
 static string QuerySddl(string name){
  IntPtr scm=OpenSCManager(null,null,1);if(scm==IntPtr.Zero)throw new InvalidOperationException("scm_open_failed:"+Marshal.GetLastWin32Error());
  try{IntPtr svc=OpenService(scm,name,ReadControl);if(svc==IntPtr.Zero)throw new InvalidOperationException("service_open_failed:"+Marshal.GetLastWin32Error());
   try{QueryServiceObjectSecurity(svc,Dacl,null,0,out uint needed);int err=Marshal.GetLastWin32Error();if(needed==0||err!=122)throw new InvalidOperationException("security_size_failed:"+err);
    byte[] bytes=new byte[needed];if(!QueryServiceObjectSecurity(svc,Dacl,bytes,needed,out _))throw new InvalidOperationException("security_query_failed:"+Marshal.GetLastWin32Error());
    var pin=GCHandle.Alloc(bytes,GCHandleType.Pinned);try{if(!ConvertSecurityDescriptorToStringSecurityDescriptor(pin.AddrOfPinnedObject(),1,Dacl,out IntPtr sddl,out _))throw new InvalidOperationException("sddl_conversion_failed:"+Marshal.GetLastWin32Error());try{return Marshal.PtrToStringUni(sddl)??"";}finally{LocalFree(sddl);}}finally{pin.Free();}
   }finally{CloseServiceHandle(svc);}
  }finally{CloseServiceHandle(scm);}
 }
}