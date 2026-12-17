import { SAVE_REPORT_TYPE } from '../../node-catalog/node-catalog.constant.ts';
import {
  SaveReportConfigContract,
  saveReportColumns,
  saveReportLiteralBudgetsValid,
} from '../../node-catalog/save-report.model.ts';
import type {
  EditorGraphType,
  WorkflowNodeDefinitionType,
  WorkflowValidationDiagnosticType,
} from '../workflow-validation.model.ts';

export function validateSaveReports(
  graph: EditorGraphType,
  definitions: Map<string, WorkflowNodeDefinitionType>,
): WorkflowValidationDiagnosticType[] {
  if (!definitions.has(SAVE_REPORT_TYPE)) return [];
  const diagnostics: WorkflowValidationDiagnosticType[] = [];
  let columns: string | undefined;
  graph.nodes.forEach((node, index) => {
    if (node.type !== SAVE_REPORT_TYPE) return;
    const report = (path: Array<string | number>, message: string) =>
      diagnostics.push({
        code: 'NODE_CONFIG_INVALID',
        nodeId: node.id,
        path: ['nodes', index, 'config', ...path],
        message,
      });
    const config = SaveReportConfigContract.safeParse(node.config);
    if (!config.success) {
      for (const issue of config.error.issues)
        report(
          issue.path.map((part) => (typeof part === 'number' ? part : String(part))),
          issue.code === 'custom'
            ? issue.message
            : 'Complete the required report settings using the supported values.',
        );
      return;
    }
    const current = JSON.stringify(saveReportColumns(config.data));
    if (columns !== undefined && columns !== current)
      report(['fields'], 'Use the same report columns in every Save Report node');
    columns ??= current;
    if (!saveReportLiteralBudgetsValid(config.data, node.bindings))
      report(['fields'], 'Report exceeds the size limit');
  });
  return diagnostics;
}
