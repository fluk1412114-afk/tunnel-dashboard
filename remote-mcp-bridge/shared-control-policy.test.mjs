import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldYieldControlToUser, isDesktopActionAllowed, isObservationAction } from './shared-control-policy.mjs';

test('mouse movement and mouse buttons do not take control away from AI', () => {
  assert.equal(shouldYieldControlToUser('mouseMove'), false);
  assert.equal(shouldYieldControlToUser('mouse'), false);
});

test('physical keyboard input yields control to the user', () => {
  assert.equal(shouldYieldControlToUser('keyboard'), true);
});

test('screen observation remains available while USER owns interactive control', () => {
  assert.equal(isDesktopActionAllowed('USER', 'Screenshot'), true);
  assert.equal(isDesktopActionAllowed('USER', 'ScreenInfo'), true);
  assert.equal(isDesktopActionAllowed('USER', 'AccessibilityTree'), true);
  assert.equal(isDesktopActionAllowed('USER', 'GetWindows'), true);
  assert.equal(isObservationAction('ScreenInfo'), true);
  assert.equal(isObservationAction('Click'), false);
  assert.equal(isDesktopActionAllowed('USER', 'Click'), false);
  assert.equal(isDesktopActionAllowed('USER', 'TypeText'), false);
  assert.equal(isDesktopActionAllowed('AI', 'Click'), true);
});
