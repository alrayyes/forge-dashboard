// Every test a spec's source declares, and whether it carries @smoke, either
// itself or through a describe around it. Read from the syntax tree, so a title
// built in a loop counts once.
import ts from 'typescript';

export type SpecTest = { title: string; smoke: boolean };

const declaresTest = /^test(\.(only|fixme|skip|fail|slow))?$/;
const declaresGroup = /^test\.describe(\.(only|skip|fixme|serial|parallel))*$/;

function titleOf(node: ts.Expression): string | undefined {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.getText().slice(1, -1);
  return undefined;
}

function tagsSmoke(node: ts.Expression): boolean {
  if (!ts.isObjectLiteralExpression(node)) return false;
  return node.properties.some(
    (p) =>
      ts.isPropertyAssignment(p) &&
      p.name.getText() === 'tag' &&
      /['"]@smoke['"]/.test(p.initializer.getText()),
  );
}

export function specTests(source: string): SpecTest[] {
  const found: SpecTest[] = [];
  const visit = (node: ts.Node, inSmoke: boolean) => {
    let smoke = inSmoke;
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText();
      const [first, second] = node.arguments;
      const title = first ? titleOf(first) : undefined;
      // `test.skip(condition, reason)` has no title and declares nothing.
      if (title !== undefined) {
        const tagged = second !== undefined && tagsSmoke(second);
        if (declaresGroup.test(callee)) smoke ||= tagged;
        else if (declaresTest.test(callee))
          found.push({ title, smoke: smoke || tagged });
      }
    }
    ts.forEachChild(node, (child) => visit(child, smoke));
  };
  visit(
    ts.createSourceFile('spec.ts', source, ts.ScriptTarget.Latest, true),
    false,
  );
  return found;
}
