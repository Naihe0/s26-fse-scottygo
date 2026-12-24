import {
  isShuttleStopId,
  readableDestination,
  readableName,
  readableStopName
} from '../../../common/transit-names';

test.each([
  ['FORBES AVE + MURRAY AVE FS', 'Forbes Ave at Murray Ave, far side'],
  ['CENTRE AVE + CRAIG ST NS', 'Centre Ave at Craig St, near side'],
  [
    'FORBES AVE + MOREWOOD AVE FS (CARNEGIE MELLON)',
    'Forbes Ave at Morewood Ave, far side (Carnegie Mellon)'
  ],
  ['ARLINGTON+ JOHN F.S.', 'Arlington at John, far side'],
  [
    'FREEPORT RD +HWY RT 910( WERNER CAMP)',
    'Freeport Rd at Hwy Rt 910 (Werner Camp)'
  ],
  ['LIBERTY AVE AT 7TH ST', 'Liberty Ave at 7th St'],
  [
    'MCKNIGHT RD + INTOWN SUITES DRVWY',
    'McKnight Rd at Intown Suites Driveway'
  ],
  ['BOWER HILL RD AT McLAUGHLIN RUN RD', 'Bower Hill Rd at McLaughlin Run Rd'],
  ['HOMEVILLE RD OPP MUNICIPAL RD', 'Homeville Rd opposite Municipal Rd'],
  ['UNIVERSITY BLVD PNR', 'University Blvd Park & Ride'],
  ['CENTRE AVE + UPMC SHADYSIDE', 'Centre Ave at UPMC Shadyside'],
  ["FIFTH AVE + CHILDREN'S K-MART", "Fifth Ave at Children's K-Mart"],
  ["O'HARA ST + I-79 RAMP B", "O'Hara St at I-79 Ramp B"],
  ['BUTLER ST + # 1101', 'Butler St at #1101'],
  ['  WARDEN   ST  ', 'Warden St']
])('a published stop name reads as words: %s', (published, expected) => {
  expect(readableStopName(published)).toBe(expected);
  // Saved names pass through again in the browser.
  expect(readableStopName(expected)).toBe(expected);
});

test('names written in mixed case keep their own capitals', () => {
  for (const name of [
    'Morewood Gardens Turn-around',
    'CIC at Bike Lane Sign',
    'Blvd. of Allies & Bates St.',
    'Forbes at Campus'
  ])
    expect(readableStopName(name)).toBe(name);
});

test.each([
  ['MCKEESPORT-HOMESTEAD', 'McKeesport-Homestead'],
  ['EAST BUSWAY-ALL STOPS', 'East Busway-All Stops'],
  ['LAWRENCEVILLE - WATERFRONT', 'Lawrenceville - Waterfront'],
  ['A Route- N. Oakland / W. Shadyside', 'A Route- N. Oakland / W. Shadyside']
])('a published route name reads as words: %s', (published, expected) => {
  expect(readableName(published)).toBe(expected);
});

test.each([
  ['INBOUND-DOWNTOWN', 'Downtown'],
  ['OUTBOUND-MCKEESPORT', 'McKeesport'],
  ['INBOUND-DOWNTOWN AND OAKLAND', 'Downtown and Oakland'],
  ['OUTBOUND-UNITY-TRESTLE RD', 'Unity-Trestle Rd'],
  ['OUTBOUND-LINCOLN VIA CENTRE AVENUE', 'Lincoln via Centre Avenue'],
  ['Inbound-Monongahela Incline', 'Monongahela Incline'],
  ['', '']
])('a headsign becomes a destination: %s', (published, expected) => {
  expect(readableDestination(published)).toBe(expected);
});

test('only shuttle stops have an ID that riders never see', () => {
  expect(isShuttleStopId('6EB4B1A7-82ac-43ae-92ed-422f44b5a79c')).toBe(true);
  expect(isShuttleStopId('7117')).toBe(false);
  expect(isShuttleStopId('CMU-5F-000')).toBe(false);
});
