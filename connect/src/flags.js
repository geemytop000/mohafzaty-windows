'use strict';
// All Connect flags default OFF. A flag is never a substitute for auth/membership checks.
class Flags {
  constructor(initial = {}) { this.orgs = new Set(initial.orgs || []); this.global = !!initial.global; this.kill = false; }
  connectEnabled(orgId) { return !this.kill && (this.global || this.orgs.has(orgId)); }
}
module.exports = { Flags };
