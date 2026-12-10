import {
  fakeAsync,
  flushMicrotasks,
  TestBed,
  tick,
} from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Observable, Subject, of, throwError } from 'rxjs';
import type { ListenerSummary } from '@quorum-gate/shared-types';
import { appRoutes } from '../app.routes';
import { GatewayApi } from '../gateway-api';

const listener = (id: string): ListenerSummary => ({
  id,
  name: `Listener ${id}`,
  slug: id,
  blockchain: 'bsc',
  enabled: false,
  quorum: 1,
  timeoutMs: 10000,
  providerAvailability: 1,
  successfulVerifications: 0,
  failedVerifications: 0,
  endpoints: [
    {
      id: 'node',
      name: 'Node',
      url: 'https://node.example',
      enabled: true,
      role: 'primary',
      authenticationConfigured: true,
      authenticationType: 'bearer',
    },
  ],
});

describe('routed dashboard', () => {
  let api: {
    token: string;
    listeners: jest.Mock;
    blockchains: jest.Mock;
    health: jest.Mock;
    monitoring: jest.Mock;
    updateListener: jest.Mock;
    createListener: jest.Mock;
    updateEndpoint: jest.Mock;
    addEndpoint: jest.Mock;
    importConfiguration: jest.Mock;
    exportConfiguration: jest.Mock;
  };
  let harness: RouterTestingHarness;

  beforeEach(() => {
    sessionStorage.clear();
    api = {
      token: '',
      listeners: jest.fn(() => of([listener('one'), listener('two')])),
      blockchains: jest.fn(() => of([{ id: 'bsc', name: 'BSC', methods: [] }])),
      health: jest.fn(() => of([])),
      monitoring: jest.fn(() =>
        of({
          history: [],
          statistics: {
            successfulVerifications: 3,
            failedVerifications: 1,
            disagreements: 0,
            timeouts: 0,
            averageLatencyMs: 10,
          },
        }),
      ),
      updateListener: jest.fn(() => of(listener('one'))),
      createListener: jest.fn(() => of(listener('new'))),
      updateEndpoint: jest.fn(() => of([])),
      addEndpoint: jest.fn(() => of([])),
      importConfiguration: jest.fn(() => of([])),
      exportConfiguration: jest.fn(() => of({ version: 1, listeners: [] })),
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter(appRoutes),
        { provide: GatewayApi, useValue: api },
      ],
    });
  });

  function start(url: string): HTMLElement {
    void RouterTestingHarness.create().then((value) => {
      harness = value;
    });
    flushMicrotasks();
    navigate(url);
    return harness.routeNativeElement as HTMLElement;
  }
  function navigate(url: string): void {
    void harness.navigateByUrl(url);
    flushMicrotasks();
    tick(0);
    harness.detectChanges();
    flushMicrotasks();
    harness.detectChanges();
  }
  function click(element: HTMLElement, text: string): void {
    const button = Array.from(element.querySelectorAll('button')).find(
      (item) => item.textContent?.trim() === text,
    );
    expect(button).toBeDefined();
    button?.click();
    flushMicrotasks();
    tick(0);
    harness.detectChanges();
  }
  function setInput(element: HTMLElement, name: string, value: string): void {
    const input = element.querySelector<HTMLInputElement>(
      `input[name="${name}"]`,
    );
    expect(input).not.toBeNull();
    if (input) {
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
    harness.detectChanges();
  }
  function setSelect(element: HTMLElement, name: string, value: string): void {
    const select = element.querySelector<HTMLSelectElement>(
      `select[name="${name}"]`,
    );
    expect(select).not.toBeNull();
    if (select) {
      select.value = value;
      select.dispatchEvent(new Event('change'));
    }
    harness.detectChanges();
  }

  it('uses the tab session only after connecting and restores it on startup', fakeAsync(() => {
    const element = start('/');
    expect(element.textContent).toContain('Management API connection');
    expect(api.listeners).not.toHaveBeenCalled();
    const token = element.querySelector<HTMLInputElement>('#api-token');
    expect(token).not.toBeNull();
    if (token) {
      token.value = 'test-token';
      token.dispatchEvent(new Event('input'));
    }
    click(element, 'Connect');
    expect(api.token).toBe('test-token');
    expect(sessionStorage.getItem('quorumgate-api-token')).toBe('test-token');
    expect(element.querySelector('.listener-table')).not.toBeNull();
    harness.fixture.destroy();
  }));

  it('routes management, history and listener editing without refetching definitions', fakeAsync(() => {
    sessionStorage.setItem('quorumgate-api-token', 'test-token');
    const element = start('/');
    expect(api.token).toBe('test-token');
    click(element, 'Manage');
    expect(TestBed.inject(Router).url).toBe('/listeners/one');
    expect(element.querySelector('.endpoint-table')).not.toBeNull();
    expect(api.health).toHaveBeenCalledWith('one');
    navigate('/listeners/two/history');
    expect(element.querySelector('.monitoring')?.textContent).toContain(
      'Listener two',
    );
    expect(api.monitoring).toHaveBeenCalledWith('two');
    navigate('/listeners/one/edit');
    setInput(element, 'name', 'Updated');
    click(element, 'Save listener');
    expect(api.updateListener).toHaveBeenCalledWith(
      'one',
      expect.objectContaining({
        name: 'Updated',
        endpoints: expect.arrayContaining([
          expect.objectContaining({ id: 'node' }),
        ]),
      }),
    );
    navigate('/listeners/new');
    expect(api.blockchains).toHaveBeenCalledTimes(1);
    expect(element.querySelector('.listener-editor')).not.toBeNull();
    harness.fixture.destroy();
  }));

  it('keeps existing endpoint credentials and reports missing endpoints and save errors', fakeAsync(() => {
    sessionStorage.setItem('quorumgate-api-token', 'test-token');
    const element = start('/listeners/one/endpoints/node/edit');
    expect(
      element.querySelector<HTMLSelectElement>('[name="endpointAuthType"]')
        ?.value,
    ).toBe('bearer');
    api.updateEndpoint.mockReturnValueOnce(
      throwError(() => new Error('Rejected')),
    );
    click(element, 'Save endpoint');
    expect(element.querySelector('[role="alert"]')?.textContent).toContain(
      'Rejected',
    );
    click(element, 'Save endpoint');
    expect(api.updateEndpoint).toHaveBeenCalledWith(
      'one',
      'node',
      expect.not.objectContaining({ authentication: expect.anything() }),
    );
    expect(TestBed.inject(Router).url).toBe('/listeners/one');
    navigate('/listeners/one/endpoints/missing/edit');
    expect(element.querySelector('[role="alert"]')?.textContent).toContain(
      'endpoint was not found',
    );
    expect(element.querySelector('.endpoint-form')).toBeNull();
    harness.fixture.destroy();
  }));

  it('validates replacement basic credentials and explicitly clears existing authentication', fakeAsync(() => {
    sessionStorage.setItem('quorumgate-api-token', 'test-token');
    const element = start('/listeners/one/endpoints/node/edit');
    setSelect(element, 'endpointAuthType', 'basic');
    setInput(element, 'endpointUsername', 'user');
    click(element, 'Save endpoint');
    expect(element.querySelector('[role="alert"]')?.textContent).toContain(
      'username and password',
    );
    expect(api.updateEndpoint).not.toHaveBeenCalled();
    setInput(element, 'endpointPassword', 'password');
    click(element, 'Save endpoint');
    expect(api.updateEndpoint).toHaveBeenCalledWith(
      'one',
      'node',
      expect.objectContaining({
        authentication: {
          type: 'basic',
          username: 'user',
          password: 'password',
        },
      }),
    );
    navigate('/listeners/one/endpoints/node/edit');
    setSelect(element, 'endpointAuthType', 'none');
    click(element, 'Save endpoint');
    expect(api.updateEndpoint).toHaveBeenLastCalledWith(
      'one',
      'node',
      expect.objectContaining({ clearAuthentication: true }),
    );
    harness.fixture.destroy();
  }));

  it('does not overlap polls and cancels stale requests on navigation', fakeAsync(() => {
    sessionStorage.setItem('quorumgate-api-token', 'test-token');
    const requests: Subject<ListenerSummary[]>[] = [];
    api.listeners.mockImplementation(() => {
      const request = new Subject<ListenerSummary[]>();
      requests.push(request);
      return request as Observable<ListenerSummary[]>;
    });
    const element = start('/');
    expect(requests).toHaveLength(1);
    tick(24000);
    expect(requests).toHaveLength(1);
    navigate('/listeners/two/history');
    expect(requests).toHaveLength(2);
    requests[0].next([listener('one')]);
    requests[0].complete();
    requests[1].next([listener('two')]);
    requests[1].complete();
    harness.detectChanges();
    expect(element.textContent).toContain('Listener two');
    expect(element.textContent).not.toContain('Listener one');
    expect(api.monitoring).toHaveBeenCalledWith('two');
    harness.fixture.destroy();
  }));

  it('imports configuration through its routed page and surfaces failures', fakeAsync(() => {
    sessionStorage.setItem('quorumgate-api-token', 'test-token');
    const element = start('/configuration');
    const textarea = element.querySelector<HTMLTextAreaElement>('#import-json');
    expect(textarea).not.toBeNull();
    if (textarea) {
      textarea.value = '{"version":1,"listeners":[]}';
      textarea.dispatchEvent(new Event('input'));
    }
    api.importConfiguration.mockReturnValueOnce(
      throwError(() => new Error('Invalid configuration')),
    );
    click(element, 'Import');
    expect(element.querySelector('[role="alert"]')?.textContent).toContain(
      'Invalid configuration',
    );
    click(element, 'Import');
    expect(api.importConfiguration).toHaveBeenLastCalledWith({
      version: 1,
      listeners: [],
    });
    expect(textarea?.value).toBe('');
    harness.fixture.destroy();
  }));

  it('cancels a pending history request when the listener route changes', fakeAsync(() => {
    sessionStorage.setItem('quorumgate-api-token', 'test-token');
    const first = new Subject<{ history: []; statistics: null }>();
    api.monitoring.mockImplementation((id: string) =>
      id === 'one'
        ? first
        : of({
            history: [],
            statistics: {
              successfulVerifications: 7,
              failedVerifications: 0,
              disagreements: 0,
              timeouts: 0,
              averageLatencyMs: null,
            },
          }),
    );
    const element = start('/listeners/one/history');
    navigate('/listeners/two/history');
    first.next({ history: [], statistics: null });
    first.complete();
    harness.detectChanges();
    expect(element.querySelector('.monitoring')?.textContent).toContain(
      'Listener two',
    );
    expect(element.querySelector('.monitoring')?.textContent).toContain('7');
    expect(element.querySelector('.monitoring')?.textContent).not.toContain(
      'Listener one',
    );
    harness.fixture.destroy();
  }));

  it('keeps listener actions available if health monitoring fails', fakeAsync(() => {
    sessionStorage.setItem('quorumgate-api-token', 'test-token');
    api.health.mockReturnValue(
      throwError(() => new Error('Health unavailable')),
    );
    const element = start('/listeners/one');
    expect(element.querySelector('[role="alert"]')?.textContent).toContain(
      'Health unavailable',
    );
    expect(element.querySelector('.endpoint-table')?.textContent).toContain(
      'Node',
    );
    navigate('/listeners/missing');
    expect(element.querySelector('[role="alert"]')?.textContent).toContain(
      'listener was not found',
    );
    expect(element.querySelector('.endpoint-table')).toBeNull();
    harness.fixture.destroy();
  }));

  it('stops polling when navigating to an editor and submits a new listener', fakeAsync(() => {
    sessionStorage.setItem('quorumgate-api-token', 'test-token');
    const element = start('/');
    navigate('/listeners/new');
    const calls = api.listeners.mock.calls.length;
    tick(24000);
    expect(api.listeners).toHaveBeenCalledTimes(calls);
    setInput(element, 'name', 'New listener');
    setInput(element, 'slug', 'new-listener');
    click(element, 'Create listener');
    expect(api.createListener).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'New listener',
        slug: 'new-listener',
        endpoints: [],
      }),
    );
    expect(TestBed.inject(Router).url).toBe('/');
    harness.fixture.destroy();
  }));

  it('does not navigate away when an endpoint save finishes after a route change', fakeAsync(() => {
    sessionStorage.setItem('quorumgate-api-token', 'test-token');
    const pending = new Subject<ListenerSummary[]>();
    api.updateEndpoint.mockReturnValue(pending);
    const element = start('/listeners/one/endpoints/node/edit');
    click(element, 'Save endpoint');
    navigate('/listeners/two/endpoints/node/edit');
    pending.next([]);
    pending.complete();
    flushMicrotasks();
    harness.detectChanges();
    expect(TestBed.inject(Router).url).toBe(
      '/listeners/two/endpoints/node/edit',
    );
    expect(element.textContent).toContain('Listener two');
    const button = Array.from(element.querySelectorAll('button')).find(
      (item) => item.textContent?.trim() === 'Save endpoint',
    );
    expect(button?.disabled).toBe(false);
    harness.fixture.destroy();
  }));
});
