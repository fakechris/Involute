import { MouseSensor, PointerSensor, TouchSensor } from '@dnd-kit/core';
import type { PointerSensorOptions } from '@dnd-kit/core';
import { createEvent, fireEvent, screen } from '@testing-library/react';
import type { PointerEvent } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { dndMocks, renderApp } from './test/app-test-helpers';
import { App } from './App';
import { DND_ACTIVATION_DISTANCE, DND_TOUCH_HOLD, MousePointerSensor } from './routes/BoardPage';

function renderTestApp() {
  return renderApp(App);
}

function sensorOptions(sensor: unknown) {
  const calls = dndMocks.useSensor.mock.calls as unknown as [unknown, { activationConstraint: unknown }][];
  return calls.find((call) => call[0] === sensor)?.[1].activationConstraint;
}

function activates(pointerType: string) {
  const onActivation = vi.fn();
  const nativeEvent = { pointerType, isPrimary: true, button: 0 };
  const activated = MousePointerSensor.activators[0]!.handler(
    { nativeEvent } as unknown as PointerEvent,
    { onActivation } as unknown as PointerSensorOptions,
  );
  return { activated, onActivation };
}

describe('App board sensors', () => {
  it('drags with a mouse after the first pixel, and with a finger or a pen only after a hold', async () => {
    renderTestApp();
    await screen.findByRole('heading', { name: 'All issues' });

    expect(sensorOptions(MousePointerSensor)).toEqual({ distance: DND_ACTIVATION_DISTANCE });
    expect(sensorOptions(MouseSensor)).toEqual({ distance: DND_ACTIVATION_DISTANCE });
    expect(sensorOptions(TouchSensor)).toEqual(DND_TOUCH_HOLD);
    // It would pick a card up on the first pixel of a swipe.
    expect(sensorOptions(PointerSensor)).toBeUndefined();
    expect(dndMocks.useSensors).toHaveBeenCalled();
  });

  it('leaves a finger and a pen to the touch sensor, so a swipe can scroll the board', () => {
    expect(activates('mouse').activated).toBe(true);

    for (const pointerType of ['touch', 'pen']) {
      const swipe = activates(pointerType);
      expect(swipe.activated, pointerType).toBe(false);
      expect(swipe.onActivation, pointerType).not.toHaveBeenCalled();
    }
  });

  it("stops the phone's own drag of a held card, and keeps the mouse's", async () => {
    renderTestApp();
    const card = (await screen.findAllByTestId(/^issue-card-/))[0]!;
    const press = (pointerType: string) => {
      const down = createEvent.pointerDown(card);
      Object.defineProperty(down, 'pointerType', { value: pointerType });
      fireEvent(card, down);
      const start = createEvent.dragStart(card);
      Object.defineProperty(start, 'dataTransfer', { value: { setData: vi.fn(), effectAllowed: '' } });
      fireEvent(card, start);
      return start.defaultPrevented;
    };

    expect(press('touch')).toBe(true);
    expect(press('mouse')).toBe(false);
  });
});
