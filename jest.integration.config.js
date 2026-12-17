/** @type {import('jest').Config} */
module.exports = {
  displayName: 'revhub-be:integration',
  rootDir: '.',
  testEnvironment: 'node',
  testTimeout: 60000,
  maxWorkers: 1,
  moduleFileExtensions: ['js', 'json', 'ts'],
  testMatch: ['<rootDir>/test/integration/**/*.integration.spec.ts'],
  transform: {
    '^.+\\.(t|j)s$': [
      'ts-jest',
      {
        tsconfig: 'tsconfig.spec.json',
      },
    ],
  },
  reporters: [
    'default',
    [
      'jest-html-reporters',
      {
        publicPath: './reports',
        filename: 'backend-integration-report.html',
        pageTitle: 'RevHub Backend - Integration Test Report',
        expand: true,
        openReport: false,
      },
    ],
  ],
};

