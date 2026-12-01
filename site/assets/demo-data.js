/* Demo rows for the integrated page: the Connect parser/inbox output on synthetic messages
   (connect/ui/data.js on feature/wallet-pro-connect-pilot-v2), with synthetic Arabic names.
   No real customer data. */
window.MP_DEMO = {
 "items": [
  {
   "id": "tx8",
   "status": "Conflict",
   "version": 1,
   "deviceId": "phone-2",
   "autoCommitted": false,
   "autoGate": null,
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
   }
  },
  {
   "id": "tx7",
   "status": "Conflict",
   "version": 1,
   "deviceId": "phone-2",
   "autoCommitted": false,
   "autoGate": null,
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
   }
  },
  {
   "id": "tx6",
   "status": "Pending Review",
   "version": 1,
   "deviceId": "phone-1",
   "autoCommitted": false,
   "autoGate": null,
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
   "conflict": null
  },
  {
   "id": "tx5",
   "status": "Pending Review",
   "version": 1,
   "deviceId": "phone-2",
   "autoCommitted": false,
   "autoGate": null,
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
   "conflict": null
  },
  {
   "id": "tx4",
   "status": "Pending Review",
   "version": 1,
   "deviceId": "phone-2",
   "autoCommitted": false,
   "autoGate": null,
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
   "conflict": null
  },
  {
   "id": "tx3",
   "status": "Pending Review",
   "version": 1,
   "deviceId": "phone-1",
   "autoCommitted": false,
   "autoGate": null,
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
   "conflict": null
  },
  {
   "id": "tx2",
   "status": "Pending Review",
   "version": 1,
   "deviceId": "phone-1",
   "autoCommitted": false,
   "autoGate": null,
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
    "counterpartyName": "سارة حسن",
    "counterpartyPhone": "01100000001",
    "walletPhone": null,
    "reference": null
   },
   "conflict": null
  },
  {
   "id": "tx1",
   "status": "Reviewed",
   "version": 2,
   "deviceId": "phone-1",
   "autoCommitted": false,
   "autoGate": null,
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
    "counterpartyName": "محمود عبد الرحمن",
    "counterpartyPhone": "01000000001",
    "walletPhone": "01000000002",
    "reference": "026000000001"
   },
   "conflict": null
  }
 ]
};
