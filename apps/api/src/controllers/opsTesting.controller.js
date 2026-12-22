'use strict';

const testing = require('../services/ops/opsTesting.service');
const releases = require('../services/ops/opsRelease.service');
const verification = require('../services/ops/opsVerification.service');
const { wrap } = require('./ops.controller');
const { OpsError } = require('../services/ops/opsErrors');
const { success } = require('../utils/response');

/** A wrong id in the address is "not found", not a server error. */
const withId = (fn) =>
  wrap(async (req, res) => {
    for (const v of Object.values(req.params)) if (!/^[a-f0-9]{24}$/.test(v)) throw new OpsError('Not found.', 404);
    return fn(req, res);
  });

module.exports = {
  projects: wrap(async (req, res) => success(res, 'Projects', { projects: (await testing.getProjects()).map((p) => ({ name: p.name, deploy: p.deploy })) })),
  cases: wrap(async (req, res) => success(res, 'Test cases', { cases: await testing.listCases(req.user) })),
  createCase: wrap(async (req, res) => success(res, 'Saved', { case: await testing.saveCase(req.user, req.body) })),
  updateCase: withId(async (req, res) => success(res, 'Saved', { case: await testing.saveCase(req.user, req.body, req.params.id) })),
  starterCases: wrap(async (req, res) => success(res, 'Added', await testing.addStarterCases(req.user))),
  runs: wrap(async (req, res) => success(res, 'Test runs', { runs: await testing.listRuns(req.user) })),
  startRun: wrap(async (req, res) => success(res, 'Started', { run: await testing.startRun(req.user, req.body) })),
  run: withId(async (req, res) => success(res, 'Test run', { run: await testing.getRun(req.user, req.params.id) })),
  saveResult: withId(async (req, res) => success(res, 'Saved', { run: await testing.saveResult(req.user, req.params.id, req.params.resultId, req.body) })),
  finishRun: withId(async (req, res) => success(res, 'Finished', { run: await testing.finishRun(req.user, req.params.id, verification) })),

  releases: wrap(async (req, res) => success(res, 'Releases', { releases: await releases.list() })),
  createRelease: wrap(async (req, res) => success(res, 'Prepared', { release: await releases.create(req.user, req.body && req.body.project) })),
  refreshRelease: withId(async (req, res) => success(res, 'Refreshed', { release: await releases.refresh(req.params.id) })),
  cancelRelease: withId(async (req, res) => success(res, 'Cancelled', { release: await releases.cancel(req.user, req.params.id) })),
  deployRelease: withId(async (req, res) => success(res, 'Started', { release: await releases.deploy(req.user, req.params.id) })),
  markReleased: withId(async (req, res) => success(res, 'Released', { release: await releases.markReleased(req.user, req.params.id) })),
  escapedBug: withId(async (req, res) => success(res, 'Added', { release: await releases.addEscapedBug(req.user, req.params.id, req.body || {}) })),
};
