import ts from 'typescript';
import { nodeCheck } from './code.ts';

export const noExportAliases = nodeCheck({
  matches: (node) =>
    ts.isExportSpecifier(node) && node.propertyName !== undefined,
  message: 'export the original name and update its callers',
  name: 'no-export-aliases',
});
