module.exports = {
  testEnvironment: 'node',
  testMatch: ['**/*.test.ts'],
  // node_modules and lambda build output are ignored by default; nothing else to add.
  passWithNoTests: true,
  transform: {
    '^.+\\.tsx?$': ['ts-jest', {}]
  }
};
