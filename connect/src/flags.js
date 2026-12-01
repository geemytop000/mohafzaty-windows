'use strict';
// All Connect flags default OFF. A flag is never a substitute for auth/membership checks.
class Flags {
  constructor(initial = {}) { this.orgs = new Set(initial.orgs || []); this.global = !!initial.global; this.kill = false; this.privateExportOrgs = new Set(initial.privateExportOrgs || []); }
  allowPrivateExport(orgId) { return this.connectEnabled(orgId) && this.privateExportOrgs.has(orgId); } // default: nobody
  connectEnabled(orgId) { return !this.kill && (this.global || this.orgs.has(orgId)); }
}
module.exports = { Flags };
