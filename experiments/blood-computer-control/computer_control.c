#include <winsock2.h>
#include <windows.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#define TD_CONTROL_PORT 47632
#define TD_CONTROL_MAGIC 0x31435442u
#define TD_CONTROL_VERSION 2u
#define TD_OP_PING 0u
#define TD_OP_MOUSE_MOVE 1u
#define TD_OP_MOUSE_BUTTON 2u
#define TD_OP_KEY 3u
#define TD_OP_TYPE_UTF8 4u
#define TD_OP_SCROLL 5u
#define TD_MAX_TEXT 4096u
#define TD_TAG 0x5444494Eull
#pragma pack(push,1)
/* v2: 4-byte flag at offset 24. bit0 = trusted claim from the bridge (never trust it alone). */
typedef struct { uint32_t magic, version, opcode; int32_t arg0, arg1; uint32_t payload_bytes; uint32_t flags; } TdControlRequest;
typedef struct { uint32_t magic; int32_t status; uint32_t flags; } TdControlResponse;
#pragma pack(pop)

static int recv_all(SOCKET s, void *buffer, int length) {
  char *p=(char*)buffer; int done=0;
  while(done<length){int n=recv(s,p+done,length-done,0);if(n<=0)return 0;done+=n;}
  return 1;
}
static int send_all(SOCKET s, const void *buffer, int length) {
  const char *p=(const char*)buffer; int done=0;
  while(done<length){int n=send(s,p+done,length-done,0);if(n<=0)return 0;done+=n;}
  return 1;
}
static int32_t mouse_move(int32_t x,int32_t y) {
  int left=GetSystemMetrics(SM_XVIRTUALSCREEN), top=GetSystemMetrics(SM_YVIRTUALSCREEN);
  int width=GetSystemMetrics(SM_CXVIRTUALSCREEN), height=GetSystemMetrics(SM_CYVIRTUALSCREEN);
  if(width<=0||height<=0||x<left||y<top||x>=left+width||y>=top+height)return ERROR_INVALID_PARAMETER;
  INPUT in; ZeroMemory(&in,sizeof(in)); in.type=INPUT_MOUSE;
  in.mi.dx=(LONG)(((int64_t)(x-left)*65535)/(width-1>0?width-1:1));
  in.mi.dy=(LONG)(((int64_t)(y-top)*65535)/(height-1>0?height-1:1));
  in.mi.dwFlags=MOUSEEVENTF_MOVE|MOUSEEVENTF_ABSOLUTE|MOUSEEVENTF_VIRTUALDESK;
  in.mi.dwExtraInfo=(ULONG_PTR)TD_TAG;
  return SendInput(1,&in,sizeof(in))==1?0:(int32_t)GetLastError();
}
static int32_t mouse_scroll(int32_t x,int32_t y,int32_t delta) {
  if(delta==0||delta < -20||delta > 20)return ERROR_INVALID_PARAMETER;
  int32_t moved=mouse_move(x,y);if(moved!=0)return moved;
  INPUT in;ZeroMemory(&in,sizeof(in));in.type=INPUT_MOUSE;
  in.mi.mouseData=(DWORD)(delta*WHEEL_DELTA);in.mi.dwFlags=MOUSEEVENTF_WHEEL;
  in.mi.dwExtraInfo=(ULONG_PTR)TD_TAG;
  return SendInput(1,&in,sizeof(in))==1?0:(int32_t)GetLastError();
}static int32_t mouse_button(uint32_t button,uint32_t down) {
  DWORD flags=0;
  if(button==1)flags=down?MOUSEEVENTF_LEFTDOWN:MOUSEEVENTF_LEFTUP;
  else if(button==2)flags=down?MOUSEEVENTF_RIGHTDOWN:MOUSEEVENTF_RIGHTUP;
  else if(button==3)flags=down?MOUSEEVENTF_MIDDLEDOWN:MOUSEEVENTF_MIDDLEUP;
  else return ERROR_INVALID_PARAMETER;
  INPUT in;ZeroMemory(&in,sizeof(in));in.type=INPUT_MOUSE;in.mi.dwFlags=flags;
  in.mi.dwExtraInfo=(ULONG_PTR)TD_TAG;
  return SendInput(1,&in,sizeof(in))==1?0:(int32_t)GetLastError();
}
static int32_t key_event(uint32_t vk,uint32_t down) {
  if(vk==0||vk>0xFE)return ERROR_INVALID_PARAMETER;
  INPUT in;ZeroMemory(&in,sizeof(in));in.type=INPUT_KEYBOARD;in.ki.wVk=(WORD)vk;
  if(!down)in.ki.dwFlags=KEYEVENTF_KEYUP;
  in.ki.dwExtraInfo=(ULONG_PTR)TD_TAG;
  return SendInput(1,&in,sizeof(in))==1?0:(int32_t)GetLastError();
}
static int32_t type_utf8(const uint8_t *text,uint32_t bytes) {
  if(!text||!bytes||bytes>TD_MAX_TEXT)return ERROR_INVALID_PARAMETER;
  int count=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,(LPCCH)text,(int)bytes,NULL,0);
  if(count<=0)return ERROR_NO_UNICODE_TRANSLATION;
  if(count>TD_MAX_TEXT)return ERROR_INVALID_PARAMETER;
  WCHAR *wide=(WCHAR*)HeapAlloc(GetProcessHeap(),0,(SIZE_T)count*sizeof(WCHAR));
  INPUT *events=(INPUT*)HeapAlloc(GetProcessHeap(),HEAP_ZERO_MEMORY,(SIZE_T)count*2*sizeof(INPUT));
  if(!wide||!events){if(wide)HeapFree(GetProcessHeap(),0,wide);if(events)HeapFree(GetProcessHeap(),0,events);return ERROR_NOT_ENOUGH_MEMORY;}
  if(MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,(LPCCH)text,(int)bytes,wide,count)!=count){HeapFree(GetProcessHeap(),0,wide);HeapFree(GetProcessHeap(),0,events);return ERROR_NO_UNICODE_TRANSLATION;}
  for(int i=0;i<count;i++){events[i*2].type=INPUT_KEYBOARD;events[i*2].ki.wScan=wide[i];events[i*2].ki.dwFlags=KEYEVENTF_UNICODE;events[i*2].ki.dwExtraInfo=(ULONG_PTR)TD_TAG;events[i*2+1].type=INPUT_KEYBOARD;events[i*2+1].ki.wScan=wide[i];events[i*2+1].ki.dwFlags=KEYEVENTF_UNICODE|KEYEVENTF_KEYUP;events[i*2+1].ki.dwExtraInfo=(ULONG_PTR)TD_TAG;}
  UINT sent=SendInput((UINT)(count*2),events,sizeof(INPUT));
  HeapFree(GetProcessHeap(),0,wide);HeapFree(GetProcessHeap(),0,events);
  return sent==(UINT)(count*2)?0:(int32_t)GetLastError();
}
static int32_t handle_request(SOCKET client) {
  TdControlRequest req;
  if(!recv_all(client,&req,sizeof(req)))return WSAECONNRESET;
  if(req.magic!=TD_CONTROL_MAGIC||req.version!=TD_CONTROL_VERSION||req.payload_bytes>TD_MAX_TEXT)return ERROR_INVALID_DATA;
  uint8_t payload[TD_MAX_TEXT];
  if(req.payload_bytes&&!recv_all(client,payload,(int)req.payload_bytes))return WSAECONNRESET;
  int32_t status=0;
  switch(req.opcode){
    case TD_OP_PING: if(req.payload_bytes)status=ERROR_INVALID_PARAMETER; break;
    case TD_OP_MOUSE_MOVE: if(req.payload_bytes)status=ERROR_INVALID_PARAMETER;else status=mouse_move(req.arg0,req.arg1);break;
    case TD_OP_SCROLL: { int32_t delta=(int16_t)(req.flags>>16); if(req.payload_bytes||delta==0)status=ERROR_INVALID_PARAMETER;else status=mouse_scroll(req.arg0,req.arg1,delta); break; }
    case TD_OP_MOUSE_BUTTON: if(req.payload_bytes||req.arg1>1)status=ERROR_INVALID_PARAMETER;else status=mouse_button((uint32_t)req.arg0,(uint32_t)req.arg1);break;
    case TD_OP_KEY: if(req.payload_bytes||req.arg1>1)status=ERROR_INVALID_PARAMETER;else status=key_event((uint32_t)req.arg0,(uint32_t)req.arg1);break;
    case TD_OP_TYPE_UTF8: if(req.arg0||req.arg1)status=ERROR_INVALID_PARAMETER;else status=type_utf8(payload,req.payload_bytes);break;
    default: status=ERROR_NOT_SUPPORTED;break;
  }
  /* Echo the request flags so the bridge can see what the worker accepted. */
  TdControlResponse response={TD_CONTROL_MAGIC,status,req.flags};
  return send_all(client,&response,sizeof(response))?0:WSAECONNRESET;
}

__declspec(dllexport) int32_t td_control_serve(void) {
  unsigned long configured_port = TD_CONTROL_PORT;
  const char *port_env = getenv("TD_BLOOD_CONTROL_PORT");
  if (port_env && *port_env) {
    char *end = NULL;
    unsigned long parsed = strtoul(port_env, &end, 10);
    if (!end || *end || parsed < 1024 || parsed > 65535) return ERROR_INVALID_PARAMETER;
    configured_port = parsed;
  }
  WSADATA wsa;int e=WSAStartup(MAKEWORD(2,2),&wsa);if(e)return e;
  SOCKET server=socket(AF_INET,SOCK_STREAM,IPPROTO_TCP);
  if(server==INVALID_SOCKET){e=WSAGetLastError();WSACleanup();return e;}
  BOOL exclusive=TRUE;setsockopt(server,SOL_SOCKET,SO_EXCLUSIVEADDRUSE,(const char*)&exclusive,sizeof(exclusive));
  struct sockaddr_in addr;ZeroMemory(&addr,sizeof(addr));addr.sin_family=AF_INET;addr.sin_port=htons((u_short)configured_port);addr.sin_addr.s_addr=htonl(INADDR_LOOPBACK);
  if(bind(server,(struct sockaddr*)&addr,sizeof(addr))==SOCKET_ERROR||listen(server,8)==SOCKET_ERROR){e=WSAGetLastError();closesocket(server);WSACleanup();return e;}
  for(;;){SOCKET client=accept(server,NULL,NULL);if(client==INVALID_SOCKET){e=WSAGetLastError();break;}DWORD timeout=5000;setsockopt(client,SOL_SOCKET,SO_RCVTIMEO,(const char*)&timeout,sizeof(timeout));setsockopt(client,SOL_SOCKET,SO_SNDTIMEO,(const char*)&timeout,sizeof(timeout));handle_request(client);shutdown(client,SD_BOTH);closesocket(client);}closesocket(server);WSACleanup();return e;
}
