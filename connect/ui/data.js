window.MOCK = {
 "items": [
  {
   "id": "tx8",
   "orgId": "demo",
   "deviceId": "phone-2",
   "version": 1,
   "status": "Conflict",
   "conflict": {
    "with": "tx6",
    "reason": "possible_duplicate",
    "strength": "weak",
    "evidence": {
     "fields": [
      "amountMinor",
      "provider",
      "kind",
      "counterpartyLast4",
      "receivedAt"
     ],
     "windowMs": 600000
    }
   },
   "matchedOpId": null,
   "decisions": [],
   "summary": {
    "provider": "vodafone_cash",
    "kind": "send",
    "direction": "out",
    "amountMinor": 30000,
    "feeMinor": null,
    "currency": "EGP",
    "walletLast4": null,
    "counterpartyLast4": "0005",
    "occurredAt": null,
    "receivedAt": "2026-12-01T11:25:00+02:00",
    "confidence": 75,
    "confidenceBand": "review",
    "balanceHash": null,
    "ruleId": "tolerant",
    "ruleVersion": 1,
    "refHash": null
   },
   "private": {
    "counterpartyName": null,
    "counterpartyPhone": "01000000005",
    "walletPhone": null,
    "reference": null
   },
   "createdAt": 1796093647244
  },
  {
   "id": "tx7",
   "orgId": "demo",
   "deviceId": "phone-2",
   "version": 1,
   "status": "Conflict",
   "conflict": {
    "with": "tx3",
    "reason": "same_reference",
    "strength": "strong",
    "evidence": {
     "fields": [
      "refHash",
      "kind"
     ]
    }
   },
   "matchedOpId": null,
   "decisions": [],
   "summary": {
    "provider": "vodafone_cash",
    "kind": "send",
    "direction": "out",
    "amountMinor": 15000,
    "feeMinor": 100,
    "currency": "EGP",
    "walletLast4": null,
    "counterpartyLast4": "0004",
    "occurredAt": "2026-11-29T20:05:00+02:00",
    "receivedAt": "2026-12-01T11:22:00+02:00",
    "confidence": 95,
    "confidenceBand": "high",
    "balanceHash": "7ce719984c911516360810f424e64638",
    "ruleId": "vf-send-sms-1",
    "ruleVersion": 1,
    "refHash": "8bba846b71e4a52e97f776991a2f4caf"
   },
   "private": {
    "counterpartyName": null,
    "counterpartyPhone": "01000000004",
    "walletPhone": null,
    "reference": "026000000002"
   },
   "createdAt": 1796093647243
  },
  {
   "id": "tx6",
   "orgId": "demo",
   "deviceId": "phone-1",
   "version": 1,
   "status": "Pending Review",
   "conflict": null,
   "matchedOpId": null,
   "decisions": [],
   "summary": {
    "provider": "vodafone_cash",
    "kind": "send",
    "direction": "out",
    "amountMinor": 30000,
    "feeMinor": null,
    "currency": "EGP",
    "walletLast4": null,
    "counterpartyLast4": "0005",
    "occurredAt": null,
    "receivedAt": "2026-12-01T11:20:00+02:00",
    "confidence": 75,
    "confidenceBand": "review",
    "balanceHash": null,
    "ruleId": "tolerant",
    "ruleVersion": 1,
    "refHash": null
   },
   "private": {
    "counterpartyName": null,
    "counterpartyPhone": "01000000005",
    "walletPhone": null,
    "reference": null
   },
   "createdAt": 1796093647243
  },
  {
   "id": "tx5",
   "orgId": "demo",
   "deviceId": "phone-2",
   "version": 1,
   "status": "Pending Review",
   "conflict": null,
   "matchedOpId": null,
   "decisions": [],
   "summary": {
    "provider": "unknown",
    "kind": "receive",
    "direction": "in",
    "amountMinor": 50000,
    "feeMinor": null,
    "currency": "EGP",
    "walletLast4": null,
    "counterpartyLast4": "2222",
    "occurredAt": null,
    "receivedAt": "2026-12-01T11:05:00+02:00",
    "confidence": 60,
    "confidenceBand": "review",
    "balanceHash": null,
    "ruleId": "tolerant",
    "ruleVersion": 1,
    "refHash": null
   },
   "private": {
    "counterpartyName": null,
    "counterpartyPhone": "01011112222",
    "walletPhone": null,
    "reference": null
   },
   "createdAt": 1796093647243
  },
  {
   "id": "tx4",
   "orgId": "demo",
   "deviceId": "phone-2",
   "version": 1,
   "status": "Pending Review",
   "conflict": null,
   "matchedOpId": null,
   "decisions": [],
   "summary": {
    "provider": "vodafone_cash",
    "kind": "receive",
    "direction": "in",
    "amountMinor": 64000,
    "feeMinor": null,
    "currency": "EGP",
    "walletLast4": null,
    "counterpartyLast4": "2222",
    "occurredAt": null,
    "receivedAt": "2026-12-01T10:58:00+02:00",
    "confidence": 80,
    "confidenceBand": "review",
    "balanceHash": "d1d325bda713b50b93fd6e51a9dbdf8b",
    "ruleId": "tolerant",
    "ruleVersion": 1,
    "refHash": null
   },
   "private": {
    "counterpartyName": null,
    "counterpartyPhone": "01011112222",
    "walletPhone": null,
    "reference": null
   },
   "createdAt": 1796093647242
  },
  {
   "id": "tx3",
   "orgId": "demo",
   "deviceId": "phone-1",
   "version": 1,
   "status": "Pending Review",
   "conflict": null,
   "matchedOpId": null,
   "decisions": [],
   "summary": {
    "provider": "vodafone_cash",
    "kind": "send",
    "direction": "out",
    "amountMinor": 15000,
    "feeMinor": 100,
    "currency": "EGP",
    "walletLast4": null,
    "counterpartyLast4": "0004",
    "occurredAt": "2026-11-29T20:05:00+02:00",
    "receivedAt": "2026-12-01T10:31:00+02:00",
    "confidence": 95,
    "confidenceBand": "high",
    "balanceHash": "7ce719984c911516360810f424e64638",
    "ruleId": "vf-send-sms-1",
    "ruleVersion": 1,
    "refHash": "8bba846b71e4a52e97f776991a2f4caf"
   },
   "private": {
    "counterpartyName": null,
    "counterpartyPhone": "01000000004",
    "walletPhone": null,
    "reference": "026000000002"
   },
   "createdAt": 1796093647239
  },
  {
   "id": "tx2",
   "orgId": "demo",
   "deviceId": "phone-1",
   "version": 1,
   "status": "Pending Review",
   "conflict": null,
   "matchedOpId": null,
   "decisions": [],
   "summary": {
    "provider": "etisalat_cash",
    "kind": "receive",
    "direction": "in",
    "amountMinor": 330000,
    "feeMinor": null,
    "currency": "EGP",
    "walletLast4": null,
    "counterpartyLast4": "0001",
    "occurredAt": null,
    "receivedAt": "2026-12-01T10:12:00+02:00",
    "confidence": 65,
    "confidenceBand": "review",
    "balanceHash": "118496c351d4b71ae90abd2f7a00fc0b",
    "ruleId": "et-receive-sms-1",
    "ruleVersion": 1,
    "refHash": null
   },
   "private": {
    "counterpartyName": "Test User Two",
    "counterpartyPhone": "01100000001",
    "walletPhone": null,
    "reference": null
   },
   "createdAt": 1796093647237
  },
  {
   "id": "tx1",
   "orgId": "demo",
   "deviceId": "phone-1",
   "version": 2,
   "status": "Reviewed",
   "conflict": null,
   "matchedOpId": null,
   "decisions": [
    {
     "by": "rev",
     "from": "Pending Review",
     "to": "Reviewed",
     "note": "تم",
     "at": 1796093647235
    }
   ],
   "summary": {
    "provider": "vodafone_cash",
    "kind": "receive",
    "direction": "in",
    "amountMinor": 185000,
    "feeMinor": null,
    "currency": "EGP",
    "walletLast4": "0002",
    "counterpartyLast4": "0001",
    "occurredAt": "2026-11-28T09:42:00+02:00",
    "receivedAt": "2026-12-01T09:44:00+02:00",
    "confidence": 100,
    "confidenceBand": "high",
    "balanceHash": "8cc098a25d317bd2479289dc3d889490",
    "ruleId": "vf-receive-sms-1",
    "ruleVersion": 1,
    "refHash": "76df75c1b5a904945b26fa004e63f0a7"
   },
   "private": {
    "counterpartyName": "Test User One",
    "counterpartyPhone": "01000000001",
    "walletPhone": "01000000002",
    "reference": "026000000001"
   },
   "createdAt": 1796093647235
  }
 ],
 "staffItems": [
  {
   "id": "tx8",
   "orgId": "demo",
   "deviceId": "phone-2",
   "version": 1,
   "status": "Conflict",
   "conflict": {
    "with": "tx6",
    "reason": "possible_duplicate",
    "strength": "weak",
    "evidence": {
     "fields": [
      "amountMinor",
      "provider",
      "kind",
      "counterpartyLast4",
      "receivedAt"
     ],
     "windowMs": 600000
    }
   },
   "matchedOpId": null,
   "decisions": [],
   "summary": {
    "provider": "vodafone_cash",
    "kind": "send",
    "direction": "out",
    "amountMinor": 30000,
    "feeMinor": null,
    "currency": "EGP",
    "walletLast4": null,
    "counterpartyLast4": "0005",
    "occurredAt": null,
    "receivedAt": "2026-12-01T11:25:00+02:00",
    "confidence": 75,
    "confidenceBand": "review",
    "balanceHash": null,
    "ruleId": "tolerant",
    "ruleVersion": 1,
    "refHash": null
   },
   "createdAt": 1796093647244
  },
  {
   "id": "tx7",
   "orgId": "demo",
   "deviceId": "phone-2",
   "version": 1,
   "status": "Conflict",
   "conflict": {
    "with": "tx3",
    "reason": "same_reference",
    "strength": "strong",
    "evidence": {
     "fields": [
      "refHash",
      "kind"
     ]
    }
   },
   "matchedOpId": null,
   "decisions": [],
   "summary": {
    "provider": "vodafone_cash",
    "kind": "send",
    "direction": "out",
    "amountMinor": 15000,
    "feeMinor": 100,
    "currency": "EGP",
    "walletLast4": null,
    "counterpartyLast4": "0004",
    "occurredAt": "2026-11-29T20:05:00+02:00",
    "receivedAt": "2026-12-01T11:22:00+02:00",
    "confidence": 95,
    "confidenceBand": "high",
    "balanceHash": "7ce719984c911516360810f424e64638",
    "ruleId": "vf-send-sms-1",
    "ruleVersion": 1,
    "refHash": "8bba846b71e4a52e97f776991a2f4caf"
   },
   "createdAt": 1796093647243
  },
  {
   "id": "tx6",
   "orgId": "demo",
   "deviceId": "phone-1",
   "version": 1,
   "status": "Pending Review",
   "conflict": null,
   "matchedOpId": null,
   "decisions": [],
   "summary": {
    "provider": "vodafone_cash",
    "kind": "send",
    "direction": "out",
    "amountMinor": 30000,
    "feeMinor": null,
    "currency": "EGP",
    "walletLast4": null,
    "counterpartyLast4": "0005",
    "occurredAt": null,
    "receivedAt": "2026-12-01T11:20:00+02:00",
    "confidence": 75,
    "confidenceBand": "review",
    "balanceHash": null,
    "ruleId": "tolerant",
    "ruleVersion": 1,
    "refHash": null
   },
   "createdAt": 1796093647243
  },
  {
   "id": "tx5",
   "orgId": "demo",
   "deviceId": "phone-2",
   "version": 1,
   "status": "Pending Review",
   "conflict": null,
   "matchedOpId": null,
   "decisions": [],
   "summary": {
    "provider": "unknown",
    "kind": "receive",
    "direction": "in",
    "amountMinor": 50000,
    "feeMinor": null,
    "currency": "EGP",
    "walletLast4": null,
    "counterpartyLast4": "2222",
    "occurredAt": null,
    "receivedAt": "2026-12-01T11:05:00+02:00",
    "confidence": 60,
    "confidenceBand": "review",
    "balanceHash": null,
    "ruleId": "tolerant",
    "ruleVersion": 1,
    "refHash": null
   },
   "createdAt": 1796093647243
  },
  {
   "id": "tx4",
   "orgId": "demo",
   "deviceId": "phone-2",
   "version": 1,
   "status": "Pending Review",
   "conflict": null,
   "matchedOpId": null,
   "decisions": [],
   "summary": {
    "provider": "vodafone_cash",
    "kind": "receive",
    "direction": "in",
    "amountMinor": 64000,
    "feeMinor": null,
    "currency": "EGP",
    "walletLast4": null,
    "counterpartyLast4": "2222",
    "occurredAt": null,
    "receivedAt": "2026-12-01T10:58:00+02:00",
    "confidence": 80,
    "confidenceBand": "review",
    "balanceHash": "d1d325bda713b50b93fd6e51a9dbdf8b",
    "ruleId": "tolerant",
    "ruleVersion": 1,
    "refHash": null
   },
   "createdAt": 1796093647242
  },
  {
   "id": "tx3",
   "orgId": "demo",
   "deviceId": "phone-1",
   "version": 1,
   "status": "Pending Review",
   "conflict": null,
   "matchedOpId": null,
   "decisions": [],
   "summary": {
    "provider": "vodafone_cash",
    "kind": "send",
    "direction": "out",
    "amountMinor": 15000,
    "feeMinor": 100,
    "currency": "EGP",
    "walletLast4": null,
    "counterpartyLast4": "0004",
    "occurredAt": "2026-11-29T20:05:00+02:00",
    "receivedAt": "2026-12-01T10:31:00+02:00",
    "confidence": 95,
    "confidenceBand": "high",
    "balanceHash": "7ce719984c911516360810f424e64638",
    "ruleId": "vf-send-sms-1",
    "ruleVersion": 1,
    "refHash": "8bba846b71e4a52e97f776991a2f4caf"
   },
   "createdAt": 1796093647239
  },
  {
   "id": "tx2",
   "orgId": "demo",
   "deviceId": "phone-1",
   "version": 1,
   "status": "Pending Review",
   "conflict": null,
   "matchedOpId": null,
   "decisions": [],
   "summary": {
    "provider": "etisalat_cash",
    "kind": "receive",
    "direction": "in",
    "amountMinor": 330000,
    "feeMinor": null,
    "currency": "EGP",
    "walletLast4": null,
    "counterpartyLast4": "0001",
    "occurredAt": null,
    "receivedAt": "2026-12-01T10:12:00+02:00",
    "confidence": 65,
    "confidenceBand": "review",
    "balanceHash": "118496c351d4b71ae90abd2f7a00fc0b",
    "ruleId": "et-receive-sms-1",
    "ruleVersion": 1,
    "refHash": null
   },
   "createdAt": 1796093647237
  },
  {
   "id": "tx1",
   "orgId": "demo",
   "deviceId": "phone-1",
   "version": 2,
   "status": "Reviewed",
   "conflict": null,
   "matchedOpId": null,
   "decisions": [
    {
     "by": "rev",
     "from": "Pending Review",
     "to": "Reviewed",
     "note": "تم",
     "at": 1796093647235
    }
   ],
   "summary": {
    "provider": "vodafone_cash",
    "kind": "receive",
    "direction": "in",
    "amountMinor": 185000,
    "feeMinor": null,
    "currency": "EGP",
    "walletLast4": "0002",
    "counterpartyLast4": "0001",
    "occurredAt": "2026-11-28T09:42:00+02:00",
    "receivedAt": "2026-12-01T09:44:00+02:00",
    "confidence": 100,
    "confidenceBand": "high",
    "balanceHash": "8cc098a25d317bd2479289dc3d889490",
    "ruleId": "vf-receive-sms-1",
    "ruleVersion": 1,
    "refHash": "76df75c1b5a904945b26fa004e63f0a7"
   },
   "createdAt": 1796093647235
  }
 ],
 "counts": {
  "total": 8,
  "byStatus": {
   "Reviewed": 1,
   "Pending Review": 5,
   "Conflict": 2
  },
  "byProvider": {
   "vodafone_cash": 6,
   "etisalat_cash": 1,
   "unknown": 1
  }
 },
 "conflictDemo": "tx7",
 "generatedAt": "2026-12-01T11:30:00+02:00"
};
