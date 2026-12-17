/** @type {import('jest').Config} */
module.exports = {
  displayName: 'revhub-be:unit',
  rootDir: '.',
  testEnvironment: 'node',
  moduleFileExtensions: ['js', 'json', 'ts'],
  testMatch: ['<rootDir>/test/unit/**/*.spec.ts'],
  transform: {
    '^.+\\.(t|j)s$': [
      'ts-jest',
      {
        tsconfig: 'tsconfig.spec.json',
      },
    ],
  },
  collectCoverageFrom: [
    'src/config/env.validation.ts',
    'src/common/auth/auth.guard.ts',
    'src/common/auth/auth.policy.ts',
    'src/common/auth/roles.guard.ts',
    'src/common/auth/roles.policy.ts',
    'src/common/errors/api-error.ts',
    'src/common/errors/api-exception.filter.ts',
    'src/common/errors/supabase-error.mapper.ts',
    'src/catalog/physical-specs.ts',
    'src/chatbot/ergonomic-fit.ts',
    'src/chatbot/chatbot-reader-token.ts',
    'src/chatbot/chatbot-thinking.service.ts',
    'src/chatbot/llm-quota.service.ts',
    'src/chatbot/llm.provider.ts',
    'src/catalog/catalog.service.ts',
    'src/inventory/inventory.service.ts',
    'src/orders/orders.dto.ts',
    'src/orders/orders.service.ts',
    'src/payments/payments.service.ts',
    'src/inventory/inventory.dto.ts',
    'src/auth/auth.service.ts',
    'src/customer/customer.service.ts',
  ],
  coverageDirectory: '<rootDir>/coverage/unit',
  coverageReporters: ['text', 'text-summary', 'lcov', 'html'],
  coverageThreshold: {
    global: {
      statements: 70,
      branches: 70,
      functions: 70,
      lines: 70,
    },
  },
  reporters: [
    'default',
    [
      'jest-html-reporters',
      {
        publicPath: './reports',
        filename: 'backend-unit-report.html',
        pageTitle: 'RevHub Backend - Unit Test Report',
        expand: true,
        openReport: false,
      },
    ],
  ],
};
