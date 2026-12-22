import '@angular/compiler';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Event as BridgeEvent, EventService, EventStatus, EventType } from '@ergo-tools/service';
import { Injector } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { EventsComponent } from '../src/app/statistics/events.component';
import { NavigationService } from '../src/app/service/navigation.service';

test('events screen subscribes before requesting and displays every update newest first', async () => {
  const service = new EventService();
  const injector = {
    get(token: unknown) {
      return token === EventService ? service : {};
    },
  } as Injector;
  const component = new EventsComponent(injector);
  const oldWindow = globalThis.window;
  const oldDocument = globalThis.document;
  Object.assign(globalThis, {
    window: { addEventListener() {}, innerHeight: 800 },
    document: {
      body: { style: {}, scrollTop: 0 },
      documentElement: { style: {} },
      querySelector: () => null,
    },
  });

  const older = { id: 'older', date: new Date('2026-07-01') } as BridgeEvent;
  const newer = { id: 'newer', date: new Date('2026-07-02') } as BridgeEvent;
  const input = [older, newer];
  await service.subscribeToEvent(EventType.EventsRequested, () => {
    void service.sendEventWithData(EventType.EventsChanged, input);
  });

  try {
    await component.ngOnInit();
    assert.deepEqual(component.events?.map((event) => event.id), ['newer', 'older']);
    assert.deepEqual(component.visibleEvents.map((event) => event.id), ['newer', 'older']);
    assert.deepEqual(input.map((event) => event.id), ['older', 'newer']);
    const mixedStatuses = [
      { id: 'unknown', date: new Date('2026-07-04') },
      { id: 'completed', status: EventStatus.Completed, date: new Date('2026-07-03') },
      { id: 'processing-old', status: EventStatus.Processing, date: new Date('2026-07-01') },
      { id: 'processing-new', status: EventStatus.Processing, date: new Date('2026-07-02') },
    ] as BridgeEvent[];
    await service.sendEventWithData(EventType.EventsChanged, mixedStatuses);
    assert.deepEqual(component.visibleEvents.map((event) => event.id), [
      'processing-new', 'processing-old', 'completed', 'unknown',
    ]);
    assert.equal(component.eventStatus.Processing, 'Processing');
    assert.equal(component.eventStatus.Completed, 'Completed');
    const manyEvents = Array.from({ length: 250 }, (_, index) => ({
      id: `${index}`,
      date: new Date(Date.UTC(2026, 6, 1, 0, index)),
    } as BridgeEvent));
    await service.sendEventWithData(EventType.EventsChanged, manyEvents);
    assert.equal(component.visibleEvents.length, 100);
    assert.equal(component.visibleEvents[0].id, '249');
    component.loadMoreEvents();
    assert.equal(component.visibleEvents.length, 200);
    await service.sendEventWithData(EventType.EventsChanged, manyEvents.slice(0, 240));
    assert.equal(component.visibleEvents.length, 200);
    assert.equal(component.visibleEvents[0].id, '239');
    component.loadMoreEvents();
    assert.equal(component.visibleEvents.length, 240);
    component.loadMoreEvents();
    assert.equal(component.visibleEvents.length, 240);
    await service.sendEventWithData(EventType.EventsChanged, []);
    assert.deepEqual(component.events, []);
    assert.deepEqual(component.visibleEvents, []);
    await component.ngOnDestroy();
    await service.sendEventWithData(EventType.EventsChanged, input);
    assert.deepEqual(component.events, []);
  } finally {
    Object.assign(globalThis, { window: oldWindow, document: oldDocument });
  }
});

test('events is reachable by navigation and swipe without exposing alternate performance screen', () => {
  const oldStorage = globalThis.localStorage;
  const values = new Map<string, string>([['performanceScreen', '/chainperformance']]);
  Object.assign(globalThis, {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    },
  });
  const routerEvents = new Subject<NavigationEnd>();
  const router = { events: routerEvents, url: '/', navigate() {} } as unknown as Router;
  try {
    const navigation = new NavigationService(router, new EventService());
    routerEvents.next(new NavigationEnd(1, '/events', '/events'));
    assert.equal(navigation.currentNavigationIndex, 3);
    assert.equal(navigation.navigateRight().route, '/statistics');
    assert.equal(navigation.navigateLeft().route, '/events');
    assert.equal(navigation.navigateLeft().route, '/watchers');
    routerEvents.next(new NavigationEnd(2, '/performance', '/performance'));
    assert.equal(navigation.currentNavigationIndex, 1);
    routerEvents.next(new NavigationEnd(3, '/watchersperformance', '/watchersperformance'));
    assert.equal(navigation.currentNavigationIndex, 2);
  } finally {
    Object.assign(globalThis, { localStorage: oldStorage });
  }
});
