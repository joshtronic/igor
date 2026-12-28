const named = [
  /\.(test|spec)\.[^/]+$/,
  /_(test|spec)\.[^/]+$/,
  /(^|\/)test_[^/]+$/,
  /(^|\/)(tests?|spec|__tests__)\//,
  /Tests?\.(java|kt|cs|swift|scala)$/,
];

export function isTestFile(file: string): boolean {
  return named.some((pattern) => pattern.test(file));
}
