export default {
  preset: 'ts-jest',
  transform: {
    '^.+\\.tsx?$': 'ts-jest',
  },
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
    '\\.(scss|css|woff2?)$': '<rootDir>/src/__mocks__/styleMock.ts'
  },
  testEnvironment: 'node',
  // Browser tests (e2e/) run with Playwright: npm run test:e2e.
  roots: ['<rootDir>/src'],
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json', 'node'],
};
