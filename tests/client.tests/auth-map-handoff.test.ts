/** @jest-environment jsdom */
const mockRequest = jest.fn();
const mockLoggedIn = jest.fn();
const mockNavigate = jest.fn();
jest.mock('axios', () => ({ request: mockRequest, post: jest.fn() }));
jest.mock('../../client/scripts/components/app-header', () => ({}));
jest.mock('../../client/scripts/services/auth.service', () => ({
  authService: { isLoggedIn: mockLoggedIn }
}));
jest.mock('../../client/scripts/utils/map-auth-return', () => {
  const actual = jest.requireActual(
    '../../client/scripts/utils/map-auth-return'
  );
  return {
    ...actual,
    returnFromSignIn: () => mockNavigate(actual.signInReturnPath()),
    continueWithoutAccount: () => mockNavigate(actual.mapReturnPath())
  };
});
const flush = async () => {
  for (let i = 0; i < 16; i++) await Promise.resolve();
};
const authenticated = {
  status: 200,
  data: {
    name: 'AuthenticatedUser',
    payload: {
      token: 'new-session',
      user: { credentials: { username: 'member' }, agreed: true }
    }
  }
};

beforeEach(() => {
  jest.resetModules();
  jest.useFakeTimers();
  mockRequest.mockReset();
  mockLoggedIn.mockReset().mockResolvedValue(false);
  mockNavigate.mockReset();
  localStorage.clear();
  history.replaceState(
    null,
    '',
    '/auth?returnTo=https://evil.example#/map?r=61C&s=PRT%2CCMU&dir=OB&token=private&lat=40.412345'
  );
  document.body.innerHTML =
    '<form id="login-form"><input id="login-username" value="member"><input id="login-password" value="password"><button id="login-btn">Login</button></form><p id="status"></p><div id="terms-modal" inert><button id="terms-accept">Accept</button><button id="terms-decline">Decline</button></div>';
});
afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
  document.body.innerHTML = '';
});

test('successful sign-in returns the recipient to the sanitized shared map filters', async () => {
  mockRequest.mockResolvedValueOnce(authenticated);
  await import('../../client/scripts/auth');
  document
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { cancelable: true }));
  await flush();
  await jest.advanceTimersByTimeAsync(1200);
  expect(localStorage.getItem('token')).toBe('new-session');
  expect(mockNavigate).toHaveBeenCalledWith('/#/map?r=61C&s=PRT%2CCMU&dir=OB');
  expect(mockLoggedIn).not.toHaveBeenCalled();
});

test('terms acceptance and refreshed login keep the same shared map handoff', async () => {
  mockRequest
    .mockResolvedValueOnce({
      status: 401,
      data: { name: 'UnauthorizedRequest' }
    })
    .mockResolvedValueOnce({ status: 200, data: {} })
    .mockResolvedValueOnce(authenticated);
  await import('../../client/scripts/auth');
  document
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { cancelable: true }));
  await flush();
  document.getElementById('terms-accept')!.click();
  await flush();
  await jest.advanceTimersByTimeAsync(1200);
  expect(mockRequest).toHaveBeenCalledTimes(3);
  expect(mockNavigate).toHaveBeenCalledWith('/#/map?r=61C&s=PRT%2CCMU&dir=OB');
});

test('a validated existing session follows the safe map handoff without signing in again', async () => {
  localStorage.setItem('token', 'existing-session');
  mockLoggedIn.mockResolvedValueOnce(true);
  await import('../../client/scripts/auth');
  await flush();
  expect(mockLoggedIn).toHaveBeenCalledTimes(1);
  expect(mockNavigate).toHaveBeenCalledWith('/#/map?r=61C&s=PRT%2CCMU&dir=OB');
  expect(mockRequest).not.toHaveBeenCalled();
});

test.each([
  ['/auth#/account', '/account'],
  ['/auth#/subscriptions', '/subscriptions'],
  ['/auth#/notifications', '/notifications']
])(
  'a validated session at %s returns to that section',
  async (path, destination) => {
    history.replaceState(null, '', path);
    localStorage.setItem('token', 'existing-session');
    mockLoggedIn.mockResolvedValueOnce(true);
    await import('../../client/scripts/auth');
    await flush();
    expect(mockNavigate).toHaveBeenCalledWith(destination);
  }
);

test('signing in from a guest section comes back to it with guest places', async () => {
  history.replaceState(null, '', '/auth#/subscriptions');
  localStorage.setItem(
    'scottygo:rider-shortcuts:v2:guest',
    JSON.stringify({
      stops: [{ stopId: '4407', stopName: 'Forbes', lat: 40.44, lon: -79.94 }]
    })
  );
  const memberToken = `head.${btoa(JSON.stringify({ userId: 'member-id' }))}.sig`;
  mockRequest.mockResolvedValueOnce({
    ...authenticated,
    data: {
      ...authenticated.data,
      payload: { ...authenticated.data.payload, token: memberToken }
    }
  });
  await import('../../client/scripts/auth');
  document
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { cancelable: true }));
  await flush();
  await jest.advanceTimersByTimeAsync(1200);
  expect(mockNavigate).toHaveBeenCalledWith('/subscriptions');
  expect(localStorage.getItem('scottygo:rider-shortcuts:v2:guest')).toBeNull();
  expect(
    localStorage.getItem(
      `scottygo:rider-shortcuts:v2:${encodeURIComponent('user:member-id')}`
    )
  ).toContain('4407');
});

test('Continue without an account keeps only the shared map view', async () => {
  document.body.insertAdjacentHTML(
    'beforeend',
    '<a href="/" data-guest-continue>Continue without an account</a>'
  );
  await import('../../client/scripts/auth');
  expect(
    document.querySelector('[data-guest-continue]')!.getAttribute('href')
  ).toBe('/#/map?r=61C&s=PRT%2CCMU&dir=OB');
});

test('declining the terms keeps the account closed and opens the shared map as a guest', async () => {
  mockRequest.mockResolvedValueOnce({
    status: 401,
    data: { name: 'UnauthorizedRequest' }
  });
  document.body.insertAdjacentHTML(
    'beforeend',
    '<div id="decline-modal" inert><button id="decline-ok">OK</button></div>'
  );
  await import('../../client/scripts/auth');
  document
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { cancelable: true }));
  await flush();
  document.getElementById('terms-decline')!.click();
  const declined = document.getElementById('decline-modal')!;
  expect(declined.hasAttribute('inert')).toBe(false);
  document.getElementById('decline-ok')!.click();
  expect(mockNavigate).toHaveBeenCalledWith('/#/map?r=61C&s=PRT%2CCMU&dir=OB');
  expect(localStorage.getItem('token')).toBeNull();
  expect(mockRequest).toHaveBeenCalledTimes(1);
});

test.each(['/auth', '/auth?returnTo=https://evil.example', '/auth#/account?r=61A'])(
  'ordinary or unrecognized auth URL %s does not activate the session shortcut',
  async (path) => {
    history.replaceState(null, '', path);
    localStorage.setItem('token', 'existing-session');
    mockLoggedIn.mockResolvedValueOnce(true);
    await import('../../client/scripts/auth');
    await flush();
    expect(mockLoggedIn).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  }
);

test('a rejected session or failed login keeps the shared filters available for retry', async () => {
  localStorage.setItem('token', 'expired-session');
  mockRequest.mockResolvedValueOnce({
    status: 503,
    data: { message: 'Please retry' }
  });
  await import('../../client/scripts/auth');
  await flush();
  document
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { cancelable: true }));
  await flush();
  await jest.advanceTimersByTimeAsync(1200);
  expect(mockNavigate).not.toHaveBeenCalled();
  expect(window.location.hash).toContain('r=61C');
  expect(document.getElementById('status')!.textContent).toContain(
    'Please retry'
  );
});
