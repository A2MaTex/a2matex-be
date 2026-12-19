import { SetVariableConfigContract } from '../../node-catalog/set-variable.model.ts';
import { WORKFLOW_VALIDATION_DIAGNOSTIC_MESSAGES } from '../../../shared/constants/workflow-validation.constant.ts';
import type {
  EditorGraphType,
  WorkflowValidationDiagnosticType,
} from '../workflow-validation.model.ts';

export function validateSetVariableConfig(
  node: EditorGraphType['nodes'][number],
  index: number,
): WorkflowValidationDiagnosticType[] {
  const parsed = SetVariableConfigContract.safeParse(node.config);
  if (parsed.success) return [];
  return parsed.error.issues.flatMap((issue) => {
    const base = issue.path.map((part) => (typeof part === 'number' ? part : String(part)));
    const paths =
      issue.code === 'unrecognized_keys' ? issue.keys.map((key) => [...base, key]) : [base];
    return paths.map((path) => ({
      code: 'NODE_CONFIG_INVALID' as const,
      nodeId: node.id,
      path: ['nodes', index, 'config', ...path],
      message:
        issue.code === 'custom'
          ? issue.message
          : WORKFLOW_VALIDATION_DIAGNOSTIC_MESSAGES.NODE_CONFIG_INVALID,
    }));
  });
}
