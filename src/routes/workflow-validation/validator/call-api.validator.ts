import {
  CallApiConfigContract,
  callApiLiteralBudgetsValid,
} from '../../node-catalog/call-api.model.ts';
import type {
  EditorGraphType,
  WorkflowValidationDiagnosticType,
} from '../workflow-validation.model.ts';

export function validateCallApiConfig(
  node: EditorGraphType['nodes'][number],
  index: number,
): WorkflowValidationDiagnosticType[] {
  const diagnostics: WorkflowValidationDiagnosticType[] = [];
  const report = (path: Array<string | number>, message: string) =>
    diagnostics.push({
      code: 'NODE_CONFIG_INVALID',
      nodeId: node.id,
      path: ['nodes', index, ...path],
      message,
    });
  const parsed = CallApiConfigContract.safeParse(node.config);
  if (!parsed.success) {
    for (const issue of parsed.error.issues)
      report(
        ['config', ...issue.path.map((p) => (typeof p === 'number' ? p : String(p)))],
        issue.code === 'custom'
          ? issue.message
          : 'Complete the required request settings using the supported values.',
      );
  } else if (!callApiLiteralBudgetsValid(parsed.data, node.bindings))
    report(['config'], 'Request exceeds the encoded URL, header or body budget.');
  if ((node.retryPolicy?.maxAttempts ?? 1) !== 1 || (node.retryPolicy?.delayMs ?? 0) !== 0)
    report(['retryPolicy'], 'Call API supports one attempt and no automatic retry.');
  return diagnostics;
}
