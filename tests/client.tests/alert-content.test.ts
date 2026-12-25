/** @jest-environment jsdom */

import {
  appendLinkedText,
  formatAlertMetadata,
  formatNotificationTime,
  notificationTopics,
  routeMapUrl,
  safeHttpUrl
} from '../../client/scripts/utils/alert-content';
import {
  createLiveUpdateCard,
  createServiceAlertCard
} from '../../client/scripts/utils/notification-card';
import type {
  INotification,
  IServiceAlert
} from '../../common/transit.interface';

const context = {
  routes: [
    {
      id: '71C',
      name: 'Point Breeze',
      color: '#1e7a4f',
      destinations: { INBOUND: 'Oakland', OUTBOUND: 'Wilkinsburg' }
    }
  ]
};
const alert: IServiceAlert = {
  id: 'one',
  headerText: 'A service change',
  descriptionText: 'Please check your route.',
  routeIds: ['71C'],
  activePeriods: []
};

describe('safe alert links', () => {
  test.each([
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    '//example.com',
    '/relative',
    'mailto:test@example.com',
    'https://user:password@example.com',
    'https://example.com\\evil',
    'https://example.com/a\nb',
    'https://example.com/\u0000',
    'https://',
    'http://[broken'
  ])('rejects %s', (value) => {
    expect(safeHttpUrl(value)).toBeNull();
  });

  test('permits only explicit valid web protocols and encodes the parsed destination', () => {
    expect(safeHttpUrl(' HTTPS://example.com/a?q=one&b=two ')).toBe(
      'https://example.com/a?q=one&b=two'
    );
    expect(safeHttpUrl('http://example.com')).toBe('http://example.com/');
  });

  test('preserves feed text and trailing punctuation without creating HTML', () => {
    const container = document.createElement('p');
    const text =
      '<img src=x onerror=alert(1)> See https://example.com/route?q=a&b=c. Then (https://example.com/a_(b)).';
    appendLinkedText(container, text);
    expect(container.textContent).toBe(text);
    expect(container.querySelector('img')).toBeNull();
    const links = [...container.querySelectorAll('a')];
    expect(links.map((link) => link.href)).toEqual([
      'https://example.com/route?q=a&b=c',
      'https://example.com/a_(b)'
    ]);
    expect(
      links.every(
        (link) => link.target === '_blank' && link.rel === 'noopener noreferrer'
      )
    ).toBe(true);
  });

  test('ends URLs at markup separators and keeps unsupported URL syntax literal', () => {
    const container = document.createElement('p');
    const text =
      'https://rebrand.ly/v1uafmq>Touchatrunk javascript:alert(1) https://user:pass@example.com https://example.com/path"onclick="evil';
    appendLinkedText(container, text);
    expect(container.textContent).toBe(text);
    expect(
      [...container.querySelectorAll('a')].map((link) => link.href)
    ).toEqual(['https://rebrand.ly/v1uafmq', 'https://example.com/path']);
    expect(container.querySelector('[onclick]')).toBeNull();
  });

  test('encodes route identifiers as a single map parameter', () => {
    expect(routeMapUrl('CMU-123&dir=OB/#x')).toBe(
      '/#/map?r=CMU-123%26dir%3DOB%2F%23x'
    );
  });
});

describe('notification metadata and cards', () => {
  test('topics and labels use only actual recognized metadata', () => {
    expect(
      notificationTopics(['crowdedness', 'crowdedness', 'condition', 'evil'])
    ).toEqual(['Crowding', 'Bus condition']);
    expect(notificationTopics()).toEqual([]);
    expect(formatAlertMetadata('DETOUR')).toBe('Detour');
    expect(formatAlertMetadata('UNKNOWN_EFFECT')).toBeNull();
    expect(formatAlertMetadata('<img>')).toBeNull();
  });

  test('handles current, old, future and invalid timestamps without NaN or negative ages', () => {
    const now = Date.parse('2026-09-19T12:00:00Z');
    expect(formatNotificationTime('2026-09-19T11:59:30Z', now)).toBe(
      'Just now'
    );
    expect(formatNotificationTime('2026-09-19T11:45:00Z', now)).toBe(
      '15 min ago'
    );
    expect(formatNotificationTime('2026-09-19T10:00:00Z', now)).toBe(
      '2 hr ago'
    );
    expect(formatNotificationTime('2026-09-17T10:00:00Z', now)).not.toContain(
      'hr ago'
    );
    expect(formatNotificationTime('2026-09-20T10:00:00Z', now)).not.toContain(
      'ago'
    );
    expect(formatNotificationTime('not a time', now)).toBe('Time unavailable');
  });

  test('an agency card exposes metadata, source links, and encoded route actions', () => {
    const card = createServiceAlertCard(
      {
        ...alert,
        headerText: 'Notice https://example.com/title',
        effect: 'DETOUR',
        cause: 'CONSTRUCTION',
        severityLevel: 'WARNING',
        url: 'https://example.com/full',
        routeIds: ['71C', '71C', 'CMU-12']
      },
      context
    );
    expect(card.querySelector('.notif-severity')?.textContent).toBe('Warning');
    expect(card.querySelector('.notif-topics')?.textContent).toBe(
      'Published by PRT · Detour · Construction'
    );
    expect(card.querySelectorAll('.notif-route')).toHaveLength(2);
    expect(card.querySelector('.notif-route')?.getAttribute('href')).toBe(
      '/#/map?r=71C'
    );
    // A link cannot sit inside the row, which is itself a control.
    expect(card.querySelector('summary a')).toBeNull();
    expect(card.querySelector('.notif-body a')?.getAttribute('href')).toBe(
      'https://example.com/title'
    );
    expect(card.querySelector('.notif-source')?.getAttribute('rel')).toBe(
      'noopener noreferrer'
    );
  });

  test('unknown severity and unsafe source links are not rendered', () => {
    const card = createServiceAlertCard(
      { ...alert, url: 'javascript:alert(1)' },
      context
    );
    expect(card.querySelector('.notif-severity')).toBeNull();
    expect(card.querySelector('.notif-source')).toBeNull();
  });

  test('a row says which trips do not run, and the opened card where they go', () => {
    const card = createServiceAlertCard(
      {
        ...alert,
        headerText: '71C OS',
        descriptionText: 'IB:\n9:34p - 9:59p\n10:30p - 11p\n\nOB 9:59p - 10:33p'
      },
      context
    );
    const row = card.querySelector('summary')!;
    expect(row.querySelector('.map-popup__route-badge')?.textContent).toBe(
      '71C'
    );
    expect(row.querySelector('.notif-title')?.textContent).toBe(
      '3 trips not running'
    );
    expect(
      [...card.querySelectorAll('.notif-trips li')].map((li) => li.textContent)
    ).toEqual([
      'To Oakland 9:34 – 9:59 PM, 10:30 – 11:00 PM',
      'To Wilkinsburg 9:59 – 10:33 PM'
    ]);
    // The agency's words stay available, on as few lines as they need.
    expect(card.querySelector('.notif-body')?.textContent).toBe(
      '71C OS · IB: 9:34p - 9:59p · 10:30p - 11p · OB 9:59p - 10:33p'
    );
  });

  test('a notice without a title still says what it is', () => {
    const card = createServiceAlertCard(
      { ...alert, headerText: '', descriptionText: 'Use Fifth Avenue.' },
      context
    );
    expect(card.querySelector('.notif-title')?.textContent).toBe(
      'Service alert'
    );
    expect(card.querySelector('.notif-body')?.textContent).toBe(
      'Use Fifth Avenue.'
    );
  });

  test('badges count the routes that do not fit and lead with the rider’s own', () => {
    const badges = (routeIds: string[], personal?: Set<string>) =>
      createServiceAlertCard({ ...alert, routeIds }, { ...context, personal })
        .querySelector('.notif-badges')!
        .textContent!.trim();
    expect(badges([])).toBe('PRT');
    expect(badges(['61A', '61B'])).toBe('61A 61B');
    expect(badges(['61A', '61B', '71C'])).toBe('61A +2');
    expect(badges(['61A', '61B', '71C'], new Set(['71c']))).toBe('71C +2');
  });

  test('long descriptions and extra routes have native disclosures without losing content', () => {
    const description =
      'A detailed notice. '.repeat(30) + 'https://example.com/details';
    const card = createServiceAlertCard(
      {
        ...alert,
        descriptionText: description,
        routeIds: Array.from({ length: 9 }, (_, index) => String(index))
      },
      context
    );
    expect(card.querySelector<HTMLDetailsElement>('.notif-details')?.open).toBe(
      false
    );
    expect(card.querySelector('.notif-body')?.textContent).toBe(description);
    expect(card.querySelector('.notif-details a')?.getAttribute('href')).toBe(
      'https://example.com/details'
    );
    expect(
      card.querySelector('.notif-route-details summary')?.textContent
    ).toBe('3 more routes');
    expect(card.querySelectorAll('.notif-route')).toHaveLength(9);
  });

  test('communication windows explain open ends and skip malformed dates', () => {
    const card = createServiceAlertCard(
      {
        ...alert,
        activePeriods: [
          { start: '2026-09-19T12:00:00Z', end: '' },
          { start: '', end: '2026-09-20T12:00:00Z' },
          { start: 'bad', end: 'bad' }
        ]
      },
      context
    );
    expect(card.querySelector('.notif-window summary')?.textContent).toBe(
      'Alert window'
    );
    expect(card.textContent).toContain('end not provided');
    expect(card.textContent).toContain('Until');
    expect(card.textContent).toContain('Pittsburgh time');
    expect(card.textContent).not.toContain('Invalid Date');
  });

  test('rider reports retain literal text and label the bus, topics and absolute timestamp', () => {
    const notification: INotification = {
      routeId: '71C',
      vid: '<script>',
      message: '<img src=x> https://example.com/report',
      changedFields: ['prioritySeating'],
      reportId: 'report',
      createdAt: '2026-09-19T12:00:00Z'
    };
    const card = createLiveUpdateCard(notification, context, (text) => text);
    expect(card.querySelector('script, img')).toBeNull();
    expect(card.querySelector('.notif-body')?.textContent).toBe(
      notification.message
    );
    expect(card.querySelector('.notif-topics')?.textContent).toBe(
      'Priority seating'
    );
    expect(card.querySelector('time')?.dateTime).toBe(
      notification.createdAt.replace('Z', '.000Z')
    );
    expect(card.querySelector('time')?.title).toBeTruthy();
  });

  test('a rider report’s row leaves out what its badge and title already say', () => {
    const card = createLiveUpdateCard(
      {
        routeId: '71C',
        vid: '3548',
        message: 'Bus #3548 on Route 71C — Crowdedness changed to Full',
        changedFields: ['crowdedness'],
        reportId: 'report',
        createdAt: new Date().toISOString()
      },
      context,
      (text) => text
    );
    expect(card.querySelector('.notif-title')?.textContent).toBe('Bus #3548');
    expect(card.querySelector('.notif-brief')?.textContent).toBe(
      'Crowdedness changed to Full'
    );
    expect(card.querySelector('summary time')?.textContent).toBe('Just now');
  });
});
