import { TransitSearchIndex } from '../../../server/search/transit-index';
import {
  matchesAllQueryTokens,
  toSearchTokens
} from '../../../server/search/search.utils';
import type { IRoute, IStop } from '../../../common/transit.interface';

const route = (id: string, name: string): IRoute => ({
  id,
  name,
  system: id.startsWith('CMU-') ? 'CMU' : 'PRT',
  color: '#004466',
  directions: ['OUTBOUND'],
  activeStatus: true,
  operatingDays: [1]
});
const stop = (stopId: string, stopName: string): IStop => ({
  stopId,
  stopName,
  lat: 40.44,
  lon: -79.96,
  dtradd: [],
  dtrrem: [],
  routes: ['61C', 'P1']
});

const routes = [
  route('61C', 'McKeesport - Homestead'),
  route('P1', 'East Busway All-Stops'),
  route('CMU-2', 'Fifth Avenue Shuttle')
];
const stops = [
  ...Array.from({ length: 8 }, (_, i) =>
    stop('5005' + i, 'Forbes Ave at Campus St ' + i)
  ),
  stop('5005', 'Ellsworth Avenue + Negley St'),
  stop('A', 'Shady Blvd'),
  stop('a', 'East Liberty'),
  stop('7014', 'Shady/Shadyside'),
  stop('7112', 'Fifth Avenue & Morewood'),
  stop('CMU-5F-000', 'Forbes Ave at Campus St'),
  stop('CMU-5F-000', 'Duplicated stop'),
  stop('AB-AB-AB', 'Testing a repeated substring')
];
const index = new TransitSearchIndex(routes, stops);

test('indexed results match the original scan, including ordered limits and stop route membership', () => {
  // Include fragments at the start, middle and end, plus one/two-character input.
  const queries = new Set([
    'AVENUE forbes',
    'negley & ellsworth',
    'ellsworth/NEGLEY',
    'street+negley',
    'Forbes ave Forbes',
    'Forbesave',
    'MCkees',
    '61c',
    'A',
    'a',
    '5005',
    '5',
    'er',
    'CMU-5F-000',
    'cmu',
    'CMU-2',
    'duplicated',
    'Shady Boulevard',
    'not-on-this-map',
    'AB-AB-AB',
    'fifth and morewood',
    '    ',
    'the and'
  ]);
  for (const item of stops) {
    for (const token of toSearchTokens(item.stopName + ' ' + item.stopId)) {
      for (let i = 0; i < token.length; i++) {
        for (const length of [1, 2, 3, 4, 6])
          queries.add(token.slice(i, i + length));
      }
    }
  }
  const unique = stops.filter(
    (s, i) => stops.findIndex((other) => other.stopId === s.stopId) === i
  );
  for (const query of queries) {
    const tokens = toSearchTokens(query);
    const id = query.trim().toLowerCase();
    const exact = (s: IStop) => s.stopId.toLowerCase() === id;
    const expected = {
      routes: routes
        .filter((r) => matchesAllQueryTokens(tokens, r.id + ' ' + r.name))
        .slice(0, 5),
      stops: unique
        .filter(
          (s) =>
            exact(s) ||
            matchesAllQueryTokens(tokens, s.stopName + ' ' + s.stopId)
        )
        .sort((a, b) => Number(exact(b)) - Number(exact(a)))
        .slice(0, 5)
    };
    expect({ query, ...index.search(id, tokens, 5) }).toEqual({
      query,
      ...expected
    });
  }
});

test('fragments in separate words cannot form a false match, or multiply a result', () => {
  const data = new TransitSearchIndex(
    [],
    [stop('1', 'ABCD BCDE CDEF'), stop('2', 'ABCDEF ABCDEF repeated')]
  );
  expect(
    data.search('abcdef', ['abcdef'], 5).stops.map((s) => s.stopId)
  ).toEqual(['2']);
  expect(data.search('abc', ['abc'], 5).stops.map((s) => s.stopId)).toEqual([
    '1',
    '2'
  ]);
});

test('a shuttle stop is found by name or whole ID, never by part of its UUID', () => {
  const id = '61c4b1a7-82ac-43ae-92ed-422f44b5a79c';
  const data = new TransitSearchIndex(
    [],
    [stop(id, 'Morewood Gardens'), stop('6100', 'Forbes at Campus')]
  );
  const find = (query: string) =>
    data
      .search(query.toLowerCase(), toSearchTokens(query), 5)
      .stops.map((s) => s.stopId);
  expect(find('61c')).toEqual([]);
  expect(find('morewood')).toEqual([id]);
  expect(find(id)).toEqual([id]);
  expect(find('6100')).toEqual(['6100']);
});

test('the abbreviations on a posted stop name still find its readable name', () => {
  const data = new TransitSearchIndex(
    [],
    [
      stop('1', 'Forbes Ave at Murray Ave, far side'),
      stop('2', 'Forbes Ave at Murray Ave'),
      stop('3', 'McKnight Rd at Intown Suites Driveway'),
      stop('4', 'Homeville Rd opposite Municipal Rd')
    ]
  );
  const find = (query: string) =>
    data.search('', toSearchTokens(query), 5).stops.map((s) => s.stopId);
  expect(find('FORBES AVE + MURRAY AVE FS')).toEqual(['1']);
  expect(find('MCKNIGHT RD + INTOWN SUITES DRVWY')).toEqual(['3']);
  expect(find('HOMEVILLE RD OPP MUNICIPAL RD')).toEqual(['4']);
});

test('a starting point brings the nearest matches first without replacing an exact ID', () => {
  const at = (id: string, name: string, lat: number) => ({
    ...stop(id, name),
    lat
  });
  const data = new TransitSearchIndex(
    [],
    [
      ...[5, 3, 1, 4, 2, 6].map((n) =>
        at(String(n), 'Forbes Ave at Street ' + n, 40.44 + n / 100)
      ),
      at('forbes', 'Shuttle loop', 41),
      at('9', 'Fifth Ave at Street 9', 40.44)
    ]
  );
  const near = { lat: 40.44, lng: -79.96 };
  const ids = (id: string, tokens: string[], from?: typeof near) =>
    data.search(id, tokens, 5, from).stops.map((s) => s.stopId);
  expect(ids('ave', ['forbes', 'ave'])).toEqual(['5', '3', '1', '4', '2']);
  expect(ids('ave', ['forbes', 'ave'], near)).toEqual([
    '1',
    '2',
    '3',
    '4',
    '5'
  ]);
  expect(ids('forbes', ['forbes'], near)).toEqual([
    'forbes',
    '1',
    '2',
    '3',
    '4'
  ]);
});

test('ordinary text cannot accidentally resolve to an inherited alias property', () => {
  expect(toSearchTokens('constructor Avenue')).toEqual(['constructor', 'ave']);
});
