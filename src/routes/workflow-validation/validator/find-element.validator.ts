import {
  FindElementConfigContract,
  findElementInputs,
} from '../../node-catalog/find-element.model.ts';
import {
  WORKFLOW_VALIDATION_DIAGNOSTIC_MESSAGES,
  WorkflowValidationDiagnosticCode,
} from '../../../shared/constants/workflow-validation.constant.ts';
import type {
  EditorGraphType,
  WorkflowValidationDiagnosticType,
} from '../workflow-validation.model.ts';

export function validateFindElementConfig(node: EditorGraphType['nodes'][number], index: number) {
  const parsed = FindElementConfigContract.safeParse(node.config);
  if (parsed.success) return { diagnostics: [], inputs: findElementInputs(parsed.data) };
  const diagnostics: WorkflowValidationDiagnosticType[] = parsed.error.issues.map(({ path }) => ({
    code: WorkflowValidationDiagnosticCode.NODE_CONFIG_INVALID,
    message: WORKFLOW_VALIDATION_DIAGNOSTIC_MESSAGES.NODE_CONFIG_INVALID,
    nodeId: node.id,
    path: [
      'nodes',
      index,
      'config',
      ...path.map((part) => (typeof part === 'number' ? part : String(part))),
    ],
  }));
  return { diagnostics, inputs: undefined };
}
