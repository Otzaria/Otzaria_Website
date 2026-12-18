import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ProjectConfigError, ID_KINDS, idKind, assertIdKind, buildConfig, loadProjectsConfig, projectForKind, projectUrl,
  findProjectItem, fieldValueFragment, legacyConstants, resolveProjectMeta, buildRegistry,
} from './projectConfig.js'

const throwsCode = (fn, code) => assert.throws(fn, (e) => e instanceof ProjectConfigError && e.code === code, `expected ProjectConfigError ${code}`)

// ---------- identifiers: never confuse kinds ----------
test('idKind tells the seven GitHub identifier kinds apart by prefix', () => {
  assert.equal(idKind('I_kwDOAbc'), 'issue')
  assert.equal(idKind('PR_kwDOAbc'), 'pullRequest')
  assert.equal(idKind('PVT_kwDODnnrUc4BtsNC'), 'project')
  assert.equal(idKind('PVTI_lADODnnr'), 'item')
  assert.equal(idKind('R_kgDOQu5XvQ'), 'repo')
  assert.equal(idKind('PVTSSF_lADODnnrUc4BtsNCzhr0cOY'), 'field')
  assert.equal(idKind('PVTF_lADODnnrUc4BtsNCzhr0cOU'), 'field')
  assert.equal(idKind('f75ad846'), 'option')
  assert.equal(idKind('IFSSO_kgDOA-sU3A'), 'option')
  assert.equal(idKind('IFSS_kgDOAj0-Jg'), 'issueField')
  assert.equal(idKind('PVTV_lADODnnrUc4BtsNCzgMxu6o'), 'view')
  assert.equal(idKind('PWF_lADODnnrUc4BtsNCzggNMhc'), 'workflow')
  assert.equal(idKind('nonsense'), null)
  assert.equal(idKind(42), null)
  assert.ok(ID_KINDS.includes('pullRequest') && ID_KINDS.includes('item'))
})

test('assertIdKind rejects a PR node id where an issue id is required (and vice versa)', () => {
  assert.equal(assertIdKind('issue', 'I_kwDOAbc', 'contentId'), 'I_kwDOAbc')
  throwsCode(() => assertIdKind('issue', 'PR_kwDOAbc', 'contentId'), 'wrong_id_kind')
  throwsCode(() => assertIdKind('pullRequest', 'I_kwDOAbc', 'contentId'), 'wrong_id_kind')
  throwsCode(() => assertIdKind('project', 'PVTI_x', 'projectId'), 'wrong_id_kind')
  throwsCode(() => assertIdKind('field', 'f75ad846', 'fieldId'), 'wrong_id_kind')
})

// ---------- legacy single-Project compatibility ----------
test('no configuration at all = the legacy single Project #2 (issues and PRs share it)', () => {
  const cfg = loadProjectsConfig({})
  assert.equal(cfg.mode, 'single')
  assert.equal(cfg.org, 'Otzaria')
  assert.equal(projectForKind(cfg, 'issue').number, 2)
  assert.equal(projectForKind(cfg, 'pr').number, 2)
  assert.equal(projectForKind(cfg, 'issue'), projectForKind(cfg, 'pr'))
  assert.equal(projectUrl(cfg, 'issues'), 'https://github.com/orgs/Otzaria/projects/2')
})

test('legacyConstants reproduces the old projectFields.js exports exactly', () => {
  const c = legacyConstants(loadProjectsConfig({}))
  assert.deepEqual(c, {
    PROJECT_OWNER: 'Otzaria', PROJECT_NUMBER: 2, PROJECT_URL: 'https://github.com/orgs/Otzaria/projects/2',
    STATUS_FIELD: 'Status', AREA_FIELD: 'תחום', WAITING_FIELD: 'ממתין', PRIORITY_FIELD: 'Priority',
  })
})

test('legacy workflow variable OTZ_PROJECT_NUMBER keeps working and stays single-Project', () => {
  const cfg = loadProjectsConfig({ OTZ_PROJECT_NUMBER: '7' })
  assert.equal(cfg.mode, 'single')
  assert.equal(projectForKind(cfg, 'issue').number, 7)
  assert.equal(projectForKind(cfg, 'pr').number, 7)
  assert.equal(legacyConstants(cfg).PROJECT_NUMBER, 7)
})

test('legacy variable with garbage is a loud error, never a silent default', () => {
  throwsCode(() => loadProjectsConfig({ OTZ_PROJECT_NUMBER: 'abc' }), 'invalid_project_number')
  throwsCode(() => loadProjectsConfig({ OTZ_PROJECT_NUMBER: '0' }), 'invalid_project_number')
  throwsCode(() => loadProjectsConfig({ OTZ_PROJECT_NUMBER: '2.5' }), 'invalid_project_number')
})

// ---------- two Projects ----------
test('two numbers = split mode: issues and PRs resolve to different Projects', () => {
  const cfg = loadProjectsConfig({ OTZ_PROJECT_ISSUES_NUMBER: '2', OTZ_PROJECT_PRS_NUMBER: '9' })
  assert.equal(cfg.mode, 'split')
  assert.equal(projectForKind(cfg, 'issue').number, 2)
  assert.equal(projectForKind(cfg, 'pr').number, 9)
  assert.equal(projectForKind(cfg, 'pr').key, 'pullRequests')
  assert.equal(projectUrl(cfg, 'pullRequests'), 'https://github.com/orgs/Otzaria/projects/9')
})

test('split mode refuses the same number for both Projects', () => {
  throwsCode(() => loadProjectsConfig({ OTZ_PROJECT_ISSUES_NUMBER: '2', OTZ_PROJECT_PRS_NUMBER: '2' }), 'duplicate_project_number')
})

test('split mode needs both numbers; a PR number alone is an error, an issues number alone stays single', () => {
  throwsCode(() => loadProjectsConfig({ OTZ_PROJECT_PRS_NUMBER: '9' }), 'incomplete_split_config')
  const issuesOnly = loadProjectsConfig({ OTZ_PROJECT_ISSUES_NUMBER: '4' })
  assert.equal(issuesOnly.mode, 'single')
  assert.equal(projectForKind(issuesOnly, 'pr').number, 4)
})

test('split variables win over the legacy variable, and a JSON config wins over both', () => {
  const split = loadProjectsConfig({ OTZ_PROJECT_NUMBER: '2', OTZ_PROJECT_ISSUES_NUMBER: '2', OTZ_PROJECT_PRS_NUMBER: '3' })
  assert.equal(split.mode, 'split')
  const json = loadProjectsConfig({
    OTZ_PROJECT_NUMBER: '2', OTZ_PROJECT_ISSUES_NUMBER: '2', OTZ_PROJECT_PRS_NUMBER: '3',
    OTZ_PROJECTS_CONFIG: JSON.stringify({ projects: { issues: { number: 5 }, pullRequests: { number: 6 } } }),
  })
  assert.equal(projectForKind(json, 'issue').number, 5)
  assert.equal(projectForKind(json, 'pr').number, 6)
})

test('malformed OTZ_PROJECTS_CONFIG JSON is an error', () => {
  throwsCode(() => loadProjectsConfig({ OTZ_PROJECTS_CONFIG: '{not json' }), 'invalid_json')
})

test('unknown kind is rejected', () => {
  const cfg = loadProjectsConfig({})
  throwsCode(() => projectForKind(cfg, 'discussion'), 'unknown_kind')
  throwsCode(() => projectUrl(cfg, 'nope'), 'unknown_project')
})

// ---------- validation ----------
test('config validation: org, field names, duplicates, ids of the wrong kind', () => {
  throwsCode(() => buildConfig({ org: '', projects: { issues: { number: 2 } } }), 'invalid_org')
  throwsCode(() => buildConfig({ projects: { issues: { number: 2, fields: { status: { name: '' } } } } }), 'invalid_field_name')
  throwsCode(() => buildConfig({ projects: { issues: { number: 2, fields: { status: { name: 'X' }, area: { name: 'X' } } } } }), 'duplicate_field_name')
  throwsCode(() => buildConfig({ projects: { issues: { number: 2, id: 'PVTI_notAProject' } } }), 'wrong_id_kind')
  throwsCode(() => buildConfig({ projects: { issues: { number: 2, fields: { status: { name: 'Status', id: 'PVTSSF_a', options: { x: 'PR_notAnOption' } } } } } }), 'wrong_id_kind')
  throwsCode(() => buildConfig({ projects: { issues: { number: 2 }, pullRequests: { number: 3 } }, mode: 'sideways' }), 'invalid_mode')
  throwsCode(() => buildConfig({ projects: { issues: { number: 2, accepts: ['issue', 'discussion'] } } }), 'unknown_kind')
})

test('ids may be pinned in config; the same id in both Projects is a config bug', () => {
  const ok = buildConfig({ projects: {
    issues: { number: 2, id: 'PVT_aaaa', fields: { status: { name: 'Status', id: 'PVTSSF_aaaa' } } },
    pullRequests: { number: 3, id: 'PVT_bbbb', fields: { status: { name: 'Status', id: 'PVTSSF_bbbb' } } },
  } })
  assert.equal(projectForKind(ok, 'pr').id, 'PVT_bbbb')
  throwsCode(() => buildConfig({ projects: {
    issues: { number: 2, id: 'PVT_same' }, pullRequests: { number: 3, id: 'PVT_same' },
  } }), 'shared_id')
  throwsCode(() => buildConfig({ projects: {
    issues: { number: 2, fields: { status: { name: 'Status', id: 'PVTSSF_same' } } },
    pullRequests: { number: 3, fields: { status: { name: 'Status', id: 'PVTSSF_same' } } },
  } }), 'shared_id')
})

test('built config is frozen (nobody mutates the shared object at runtime)', () => {
  const cfg = loadProjectsConfig({})
  assert.throws(() => { cfg.org = 'x' }, TypeError)
  assert.throws(() => { projectForKind(cfg, 'issue').number = 9 }, TypeError)
})

// ---------- reading a Project row of an issue / PR node ----------
const owner = { login: 'Otzaria' }
const node = (...items) => ({ projectItems: { nodes: items } })

test('findProjectItem picks the row of the Project that belongs to the item kind (never the other board)', () => {
  const cfg = loadProjectsConfig({ OTZ_PROJECT_ISSUES_NUMBER: '2', OTZ_PROJECT_PRS_NUMBER: '9' })
  const inIssues = { id: 'PVTI_1', project: { number: 2, owner } }
  const inPrs = { id: 'PVTI_2', project: { number: 9, owner } }
  const foreign = { id: 'PVTI_3', project: { number: 2, owner: { login: 'someone-else' } } }
  assert.equal(findProjectItem(cfg, node(foreign, inPrs, inIssues), 'issue').id, 'PVTI_1')
  assert.equal(findProjectItem(cfg, node(foreign, inPrs, inIssues), 'pr').id, 'PVTI_2')
  assert.equal(findProjectItem(cfg, node(inPrs), 'issue'), null, 'an issue row never resolves to the PR board')
  assert.equal(findProjectItem(cfg, node(foreign), 'issue'), null, 'another owner with the same number is not ours')
  assert.equal(findProjectItem(cfg, null, 'issue'), null)
})

test('in single mode both kinds read the same Project #2 row (old behaviour)', () => {
  const cfg = loadProjectsConfig({})
  const row = { id: 'PVTI_1', project: { number: 2, owner } }
  assert.equal(findProjectItem(cfg, node(row), 'issue').id, 'PVTI_1')
  assert.equal(findProjectItem(cfg, node(row), 'pr').id, 'PVTI_1')
})

test('when the Project id is pinned, a matching number with another id is rejected', () => {
  const cfg = buildConfig({ projects: { issues: { number: 2, id: 'PVT_real' } } })
  assert.equal(findProjectItem(cfg, node({ id: 'PVTI_1', project: { id: 'PVT_real', number: 2, owner } }), 'issue').id, 'PVTI_1')
  assert.equal(findProjectItem(cfg, node({ id: 'PVTI_1', project: { id: 'PVT_other', number: 2, owner } }), 'issue'), null)
})

// ---------- GraphQL field names come from config ----------
test('fieldValueFragment uses the configured field names, per Project', () => {
  const cfg = buildConfig({ projects: {
    issues: { number: 2 },
    pullRequests: { number: 3, fields: { waiting: { name: 'WaitingOn' } } },
  } })
  const a = fieldValueFragment(cfg, 'issues', ['status', 'waiting'])
  assert.match(a, /status:fieldValueByName\(name:"Status"\)/)
  assert.match(a, /waiting:fieldValueByName\(name:"ממתין"\)/)
  const b = fieldValueFragment(cfg, 'pullRequests', ['waiting'])
  assert.match(b, /waiting:fieldValueByName\(name:"WaitingOn"\)/)
  assert.doesNotMatch(b, /ממתין/)
  throwsCode(() => fieldValueFragment(cfg, 'issues', ['bogus']), 'unknown_field')
})

test('fieldValueFragment escapes quotes so a field name cannot break out of the query', () => {
  const cfg = buildConfig({ projects: { issues: { number: 2, fields: { area: { name: 'a"b\\c' } } } } })
  assert.match(fieldValueFragment(cfg, 'issues', ['area']), /name:"a\\"b\\\\c"/)
})

// ---------- live metadata: ids resolved per Project ----------
const liveNode = (id, statusFieldId, optionSeed) => ({
  id, number: 0,
  fields: { nodes: [
    { id: statusFieldId, name: 'Status', options: [{ id: `${optionSeed}01`, name: 'בסקירה' }, { id: `${optionSeed}02`, name: 'בעבודה' }] },
    { id: `${statusFieldId}W`, name: 'ממתין', options: [{ id: `${optionSeed}11`, name: 'סוקר' }] },
    {},
  ] },
})

test('resolveProjectMeta maps configured field names to this Project\'s live ids', () => {
  const cfg = loadProjectsConfig({ OTZ_PROJECT_ISSUES_NUMBER: '2', OTZ_PROJECT_PRS_NUMBER: '3' })
  const m = resolveProjectMeta(projectForKind(cfg, 'issue'), liveNode('PVT_issues', 'PVTSSF_issuesStatus', 'aa'))
  assert.equal(m.projectId, 'PVT_issues')
  assert.equal(m.fields.status.id, 'PVTSSF_issuesStatus')
  assert.equal(m.fields.status.options['בסקירה'], 'aa01')
  assert.equal(m.fields.waiting.options['סוקר'], 'aa11')
  assert.ok(m.problems.some((p) => p.code === 'field_missing' && p.field === 'area'), 'configured field absent in the live Project is reported')
})

test('resolveProjectMeta reports a pinned id that disagrees with the live Project', () => {
  const cfg = buildConfig({ projects: { issues: { number: 2, id: 'PVT_pinned', fields: { status: { name: 'Status', id: 'PVTSSF_pinned' } } } } })
  const m = resolveProjectMeta(projectForKind(cfg, 'issue'), liveNode('PVT_issues', 'PVTSSF_issuesStatus', 'aa'))
  assert.ok(m.problems.some((p) => p.code === 'project_id_mismatch'))
  assert.ok(m.problems.some((p) => p.code === 'field_id_mismatch' && p.field === 'status'))
})

test('registry never answers a field or option id from the other Project', () => {
  const cfg = loadProjectsConfig({ OTZ_PROJECT_ISSUES_NUMBER: '2', OTZ_PROJECT_PRS_NUMBER: '3' })
  const reg = buildRegistry(cfg, {
    issues: liveNode('PVT_issues', 'PVTSSF_issuesStatus', 'aa'),
    pullRequests: liveNode('PVT_prs', 'PVTSSF_prsStatus', 'bb'),
  })
  assert.equal(reg.fieldId('issues', 'status'), 'PVTSSF_issuesStatus')
  assert.equal(reg.fieldId('pullRequests', 'status'), 'PVTSSF_prsStatus')
  assert.equal(reg.optionId('issues', 'status', 'בסקירה'), 'aa01')
  assert.equal(reg.optionId('pullRequests', 'status', 'בסקירה'), 'bb01')
  assert.notEqual(reg.fieldId('issues', 'status'), reg.fieldId('pullRequests', 'status'))
  throwsCode(() => reg.optionId('pullRequests', 'status', 'לא קיים'), 'option_missing')
  // a field id of the issues Project is not accepted for the PR Project
  assert.doesNotThrow(() => reg.assertOwnedBy('issues', 'field', 'PVTSSF_issuesStatus'))
  throwsCode(() => reg.assertOwnedBy('pullRequests', 'field', 'PVTSSF_issuesStatus'), 'foreign_id')
  throwsCode(() => reg.assertOwnedBy('pullRequests', 'project', 'PVT_issues'), 'foreign_id')
  throwsCode(() => reg.assertOwnedBy('issues', 'item', 'PVTI_x'), 'not_ownable_kind')
})

test('registry refuses live Projects that report the same id (config pointing both numbers at one board)', () => {
  const cfg = loadProjectsConfig({ OTZ_PROJECT_ISSUES_NUMBER: '2', OTZ_PROJECT_PRS_NUMBER: '3' })
  throwsCode(() => buildRegistry(cfg, {
    issues: liveNode('PVT_same', 'PVTSSF_a', 'aa'), pullRequests: liveNode('PVT_same', 'PVTSSF_b', 'bb'),
  }), 'shared_id')
})

test('in single mode the registry holds one Project and answers for both keys', () => {
  const cfg = loadProjectsConfig({})
  const reg = buildRegistry(cfg, { issues: liveNode('PVT_one', 'PVTSSF_one', 'cc') })
  assert.equal(reg.fieldId('issues', 'status'), 'PVTSSF_one')
  assert.equal(reg.fieldId('pullRequests', 'status'), 'PVTSSF_one')
})

// ---------- PR-only fields ----------
test('PR-only fields (CI, review, conflicts, author, waiting-since, linked issues) exist only in the PR Project', () => {
  const split = loadProjectsConfig({ OTZ_PROJECT_ISSUES_NUMBER: '2', OTZ_PROJECT_PRS_NUMBER: '3' })
  const prKeys = Object.keys(projectForKind(split, 'pr').fields)
  for (const k of ['ci', 'review', 'conflicts', 'author', 'waitingSince', 'linkedIssues', 'dependsOn']) {
    assert.ok(prKeys.includes(k), `${k} in PR project`)
    assert.ok(!(k in projectForKind(split, 'issue').fields), `${k} not in issues project`)
  }
  throwsCode(() => fieldValueFragment(split, 'issues', ['ci']), 'unknown_field')
  assert.match(fieldValueFragment(split, 'pullRequests', ['ci', 'author', 'waitingSince']), /waitingSince:fieldValueByName\(name:"המתנה"\)\{\.\.\. on ProjectV2ItemFieldDateValue\{date\}\}/)
  const single = loadProjectsConfig({})
  throwsCode(() => fieldValueFragment(single, 'pullRequests', ['ci']), 'unknown_field')
  throwsCode(() => buildConfig({ projects: { issues: { number: 2, fields: { ci: { name: 'CI' } } } } }), 'unknown_field')
})

test('PR project field names are unique inside the project, and can be renamed independently of the issues project', () => {
  throwsCode(() => buildConfig({ projects: { issues: { number: 2 }, pullRequests: { number: 3, fields: { ci: { name: 'Checks' }, review: { name: 'Checks' } } } } }), 'duplicate_field_name')
  const cfg = buildConfig({ projects: { issues: { number: 2 }, pullRequests: { number: 3, fields: { waiting: { name: 'WaitingOn' } } } } })
  assert.equal(projectForKind(cfg, 'pr').fields.waiting.name, 'WaitingOn')
  assert.equal(projectForKind(cfg, 'issue').fields.waiting.name, 'ממתין')
})

test('org issue fields (Priority, Effort) are org-level: one id, options validated, shared by both Projects', () => {
  const cfg = buildConfig({
    issueFields: { priority: { id: 'IFSS_kgDOAj0-Jg', options: { High: 'IFSSO_kgDOA-sU3Q' } } },
    projects: { issues: { number: 2 }, pullRequests: { number: 3 } },
  })
  assert.equal(cfg.issueFields.priority.id, 'IFSS_kgDOAj0-Jg')
  assert.equal(cfg.issueFields.priority.options.High, 'IFSSO_kgDOA-sU3Q')
  assert.equal(cfg.issueFields.effort.name, 'Effort')
  throwsCode(() => buildConfig({ issueFields: { priority: { id: 'PVTSSF_x' } }, projects: { issues: { number: 2 } } }), 'wrong_id_kind')
  throwsCode(() => buildConfig({ issueFields: { priority: { options: { High: 'PVT_x' } } }, projects: { issues: { number: 2 } } }), 'wrong_id_kind')
})


test('unknown project keys and inherited field/option names never resolve to ids', () => {
  const cfg = loadProjectsConfig({})
  const reg = buildRegistry(cfg, { issues: liveNode('PVT_one', 'PVTSSF_one', 'cc') })
  for (const key of ['typo', 'constructor', '__proto__']) {
    throwsCode(() => reg.projectId(key), 'unknown_project')
    throwsCode(() => reg.fieldId('issues', key), 'field_missing')
    throwsCode(() => reg.optionId('issues', 'status', key), 'option_missing')
    throwsCode(() => fieldValueFragment(cfg, 'issues', [key]), 'unknown_field')
    throwsCode(() => projectForKind(cfg, key), 'unknown_kind')
  }
  throwsCode(() => buildConfig({ projects: { issues: { number: 2, fields: JSON.parse('{"__proto__": {}}') } } }), 'unknown_field')
})

test('option dictionaries preserve legal names such as __proto__', () => {
  const cfg = buildConfig({ projects: { issues: { number: 2, fields: {
    status: { options: JSON.parse('{"__proto__":"1234abcd"}') },
  } } } })
  assert.equal(cfg.projects.issues.fields.status.options.__proto__, '1234abcd')
})

test('a pinned project id must be present to select a project row', () => {
  const cfg = buildConfig({ projects: { issues: { number: 2, id: 'PVT_real' } } })
  assert.equal(findProjectItem(cfg, node({ id: 'PVTI_1', project: { number: 2, owner } }), 'issue'), null)
})

test('malformed JSON shapes and organization field names produce config errors', () => {
  for (const raw of [null, [], { projects: [] }, { projects: { issues: [] } },
    { projects: { issues: { number: 2, accepts: 'issue' } } },
    { projects: { issues: { number: 2, fields: { status: 'Status' } } } },
    { projects: { issues: { number: 2, fields: { status: { options: [] } } } } },
    { projects: { issues: { number: 2 } }, issueFields: { priority: 'Priority' } },
  ]) throwsCode(() => loadProjectsConfig({ OTZ_PROJECTS_CONFIG: JSON.stringify(raw) }), 'invalid_config')
  throwsCode(() => buildConfig({ projects: { issues: { number: 2 } }, issueFields: { priority: { name: '' } } }), 'invalid_field_name')
})
