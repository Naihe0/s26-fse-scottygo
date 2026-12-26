/*
 * For info, visit:
 * https://jestjs.io/docs/configuration
 */
import type { Config } from 'jest';

const config: Config = {
  roots: ['<rootDir>/tests'],
  setupFiles: ['<rootDir>/tests/setup-env.ts'],
  // Suites deliberately reset a shared disposable database and bind fixed ports.
  maxWorkers: 1,
  clearMocks: true,
  collectCoverage: true,
  coverageDirectory: '.coverage',
  coverageProvider: 'v8',
  preset: 'ts-jest',
  // Jest 29 loads dependencies in its CommonJS VM. Exercise the same
  // web-push v4 implementation as Node 24, including its ESM dependencies.
  transform: {
    '^.+\\.js$': ['ts-jest', { tsconfig: { allowJs: true } }]
  },
  transformIgnorePatterns: ['node_modules/(?!web-push/|agent-base/|https-proxy-agent/|proxy-agent-negotiate/)'],
  // can change test environment on CLI when running jest */
  testEnvironment: 'node', // this is for backend (server) // 'jsdom' is for frontend (client)
  testMatch: ['**/tests/**/*.test.ts']
};

export default config;
