import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateIntakePayload } from './payload.js';
import { canonicalJson, contentDigestInput, sha256Hex } from './ocj1.js';
import { buildText, buildHtml } from '../errorReportLogic.js';

const fixture = JSON.parse(readFileSync(new URL('../../../docs/text-corrections/fixtures/link_target_report_schema2.json', import.meta.url), 'utf8'));
const fresh = (mutate = () => {}) => {
  const payload = structuredClone(fixture.payload);
  delete payload.content_digest;
  mutate(payload);
  return payload;
};

test('link problem: a request without the field keeps the exact digest input of the shared fixture', () => {
  const input = fresh();
  const result = validateIntakePayload(input);
  assert.equal(result.ok, true);
  assert.equal(result.linkProblem, 'target');
  assert.deepEqual(contentDigestInput(input), fixture.digestInput);
  assert.equal(result.contentDigest, fixture.sha256);
});

test('link problem: an explicit "target" is the same report as no field at all', () => {
  const result = validateIntakePayload(fresh((p) => { p.link_problem = 'target'; }));
  assert.equal(result.ok, true);
  assert.equal(result.linkProblem, 'target');
  assert.equal(result.contentDigest, fixture.sha256);
  assert.equal('link_problem' in contentDigestInput(fresh((p) => { p.link_problem = 'target'; })), false);
});

for (const problem of ['not_a_link', 'wrong_target']) {
  test(`link problem: "${problem}" is accepted without a proposed target and is part of the digest`, () => {
    for (const proposed of [undefined, null, '', 'ברכות ג ע״א']) {
      const input = fresh((p) => {
        p.link_problem = problem;
        if (proposed === undefined) delete p.proposed_target; else p.proposed_target = proposed;
      });
      const result = validateIntakePayload(input);
      assert.equal(result.ok, true, `${problem} ${proposed}: ${result.error}`);
      assert.equal(result.kind, 'link_target');
      assert.equal(result.linkProblem, problem);
      assert.equal(result.proposedTarget, proposed ?? null);
      const digestInput = contentDigestInput(input);
      assert.equal(digestInput.link_problem, problem);
      assert.equal(digestInput.proposed_target, proposed ?? null);
      assert.equal(result.contentDigest, sha256Hex(canonicalJson(digestInput)));
      assert.notEqual(result.contentDigest, fixture.sha256);
    }
  });
}

test('link problem: each problem type signs a different report', () => {
  const digests = ['target', 'not_a_link', 'wrong_target'].map((problem) =>
    validateIntakePayload(fresh((p) => { p.link_problem = problem; })).contentDigest);
  assert.equal(new Set(digests).size, 3);
});

test('link problem: "target" still requires a proposed target', () => {
  for (const proposed of [undefined, null, '', '   ']) {
    const result = validateIntakePayload(fresh((p) => {
      p.link_problem = 'target';
      if (proposed === undefined) delete p.proposed_target; else p.proposed_target = proposed;
    }));
    assert.deepEqual([result.ok, result.error], [false, 'proposed_target_required']);
  }
});

test('link problem: unknown values, wrong types and oversized targets are rejected, never normalized', () => {
  const cases = [
    [(p) => { p.link_problem = 'missing'; }, 'invalid_link_problem', 400],
    [(p) => { p.link_problem = 'NOT_A_LINK'; }, 'invalid_link_problem', 400],
    [(p) => { p.link_problem = ' not_a_link'; }, 'invalid_link_problem', 400],
    [(p) => { p.link_problem = 1; }, 'invalid_link_problem', 400],
    [(p) => { p.link_problem = ['not_a_link']; }, 'invalid_link_problem', 400],
    [(p) => { p.link_problem = 'not_a_link'; p.proposed_target = 7; }, 'invalid_proposed_target', 400],
    [(p) => { p.link_problem = 'wrong_target'; p.proposed_target = 'א'.repeat(2001); }, 'proposed_target_too_long', 413],
  ];
  for (const [mutate, error, status] of cases) {
    const result = validateIntakePayload(fresh(mutate));
    assert.deepEqual([result.ok, result.error, result.status], [false, error, status]);
  }
});

test('link problem: the field is not allowed on other report kinds', () => {
  for (const kind of ['free_text', 'text_correction']) {
    const result = validateIntakePayload({
      schema_version: 2, report_id: 'x', report_kind: kind, link_problem: 'not_a_link',
      ...(kind === 'text_correction' ? { correction: { original_line: 'אב', original_selection: null, proposed_text: 'גד' } } : {}),
    });
    assert.deepEqual([result.ok, result.error], [false, 'link_target_fields_not_allowed']);
  }
});

test('link problem: a sent digest must cover the problem type', () => {
  const input = fresh((p) => { p.link_problem = 'not_a_link'; delete p.proposed_target; });
  input.content_digest = fixture.sha256;
  assert.equal(validateIntakePayload(input).error, 'digest_mismatch');
  input.content_digest = sha256Hex(canonicalJson(contentDigestInput(input)));
  assert.equal(validateIntakePayload(input).ok, true);
});

const mail = (mutate) => {
  const payload = fresh(mutate);
  payload.report_id = 'r1';
  return { text: buildText(payload), html: buildHtml(payload) };
};

test('link problem: the e-mail of a target report is unchanged by the new field', () => {
  const before = mail(() => {});
  assert.deepEqual(mail((p) => { p.link_problem = 'target'; }), before);
  assert.doesNotMatch(before.text, /סוג הבעיה/);
});

test('link problem: the e-mail names the problem type in plain Hebrew and says when no target was given', () => {
  const notALink = mail((p) => { p.link_problem = 'not_a_link'; delete p.proposed_target; });
  assert.match(notALink.text, /סוג הבעיה:\nזה לא קישור/);
  assert.match(notALink.text, /היעד המוצע:\nלא צוין/);
  assert.match(notALink.html, /זה לא קישור/);
  const wrong = mail((p) => { p.link_problem = 'wrong_target'; p.proposed_target = '<b>ברכות</b>'; });
  assert.match(wrong.text, /סוג הבעיה:\nהקישור לא נכון/);
  assert.match(wrong.text, /היעד המוצע:\n<b>ברכות<\/b>/);
  assert.match(wrong.html, /&lt;b&gt;ברכות&lt;\/b&gt;/);
  assert.doesNotMatch(wrong.html, /<b>ברכות<\/b>/);
});

const problemFixtures = JSON.parse(readFileSync(new URL('../../../docs/text-corrections/fixtures/link_problem_reports_schema2.json', import.meta.url), 'utf8'));

test('link problem: the shared fixture cases validate with their exact digest input, canonical form and hash', () => {
  assert.equal(problemFixtures.spec, 'OCJ-1');
  assert.ok(problemFixtures.cases.length >= 3);
  for (const { name, payload, digestInput, canonical, sha256 } of problemFixtures.cases) {
    const result = validateIntakePayload(structuredClone(payload));
    assert.equal(result.ok, true, `${name}: ${result.error}`);
    assert.equal(result.linkProblem, payload.link_problem, name);
    assert.deepEqual(contentDigestInput(payload), digestInput, name);
    assert.equal(canonicalJson(digestInput), canonical, name);
    assert.equal(sha256Hex(canonical), sha256, name);
    assert.equal(result.contentDigest, sha256, name);
  }
});
