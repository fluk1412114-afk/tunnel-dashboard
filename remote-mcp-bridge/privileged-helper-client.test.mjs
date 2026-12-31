import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getServiceSecurityDescriptor, resetPrivilegedHelperForTests } from './privileged-helper-client.mjs';

test('environment helper paths are ignored unless development mode is explicit', async () => {
  const previousDevMode = process.env.TD_PRIVILEGED_HELPER_DEV_MODE;
  try {
    delete process.env.TD_PRIVILEGED_HELPER_DEV_MODE;
    await assert.rejects(getServiceSecurityDescriptor('EventLog'), /not_packaged/);
  } finally {
    if (previousDevMode === undefined) delete process.env.TD_PRIVILEGED_HELPER_DEV_MODE;
    else process.env.TD_PRIVILEGED_HELPER_DEV_MODE = previousDevMode;
    resetPrivilegedHelperForTests();
  }
});

test('privileged helper rejects service names outside the fixed allowlist before elevation', async () => {
  await assert.rejects(
    getServiceSecurityDescriptor('UntrustedService'),
    /service_not_allowed/,
  );
});

test('privileged helper fails closed when trusted helper hash does not match', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'td-priv-helper-'));
  const helper = path.join(directory, 'helper.exe');
  const previousPath = process.env.TD_PRIVILEGED_HELPER_PATH;
  const previousHash = process.env.TD_PRIVILEGED_HELPER_SHA256;
  const previousDevMode = process.env.TD_PRIVILEGED_HELPER_DEV_MODE;
  try {
    await fs.writeFile(helper, 'not-an-executable');
    process.env.TD_PRIVILEGED_HELPER_DEV_MODE = '1';
    process.env.TD_PRIVILEGED_HELPER_PATH = helper;
    process.env.TD_PRIVILEGED_HELPER_SHA256 = '0'.repeat(64);
    await assert.rejects(getServiceSecurityDescriptor('EventLog'), /integrity_mismatch/);
  } finally {
    resetPrivilegedHelperForTests();
    if (previousPath === undefined) delete process.env.TD_PRIVILEGED_HELPER_PATH;
    else process.env.TD_PRIVILEGED_HELPER_PATH = previousPath;
    if (previousHash === undefined) delete process.env.TD_PRIVILEGED_HELPER_SHA256;
    else process.env.TD_PRIVILEGED_HELPER_SHA256 = previousHash;
    if (previousDevMode === undefined) delete process.env.TD_PRIVILEGED_HELPER_DEV_MODE;
    else process.env.TD_PRIVILEGED_HELPER_DEV_MODE = previousDevMode;
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('helper integrity configuration requires an absolute path and SHA-256 digest', async () => {
  const previousPath = process.env.TD_PRIVILEGED_HELPER_PATH;
  const previousHash = process.env.TD_PRIVILEGED_HELPER_SHA256;
  const previousDevMode = process.env.TD_PRIVILEGED_HELPER_DEV_MODE;
  try {
    process.env.TD_PRIVILEGED_HELPER_DEV_MODE = '1';
    process.env.TD_PRIVILEGED_HELPER_PATH = 'relative-helper.exe';
    process.env.TD_PRIVILEGED_HELPER_SHA256 = '';
    await assert.rejects(getServiceSecurityDescriptor('EventLog'), /integrity_configuration_missing/);
  } finally {
    resetPrivilegedHelperForTests();
    if (previousPath === undefined) delete process.env.TD_PRIVILEGED_HELPER_PATH;
    else process.env.TD_PRIVILEGED_HELPER_PATH = previousPath;
    if (previousHash === undefined) delete process.env.TD_PRIVILEGED_HELPER_SHA256;
    else process.env.TD_PRIVILEGED_HELPER_SHA256 = previousHash;
    if (previousDevMode === undefined) delete process.env.TD_PRIVILEGED_HELPER_DEV_MODE;
    else process.env.TD_PRIVILEGED_HELPER_DEV_MODE = previousDevMode;
  }
});
