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

test('ordinary text cannot accidentally resolve to an inherited alias property', () => {
  expect(toSearchTokens('constructor Avenue')).toEqual(['constructor', 'ave']);
});
