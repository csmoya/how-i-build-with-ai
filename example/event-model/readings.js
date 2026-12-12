// Written by `ohc event-model --read-usage` (src/event-model/usage.mjs): one reading of real usage per day. Counts only. Do not edit.
/* global window */
window.READINGS = [
 {
  "on": "2026-12-12",
  "windowDays": 14,
  "source": "ohc event-model --read-usage",
  "outcome": {
   "value": 11,
   "of": 30
  },
  "stuck": {
   "accounts": 30,
   "neverEntered": 8,
   "enteredSavedNothing": 7,
   "steps": [
    {
     "step": "calls tools and still saves nothing",
     "n": 3,
     "last": [
      "find_notes",
      "get_overview",
      "get_overview"
     ]
    },
    {
     "step": "connects an assistant and calls nothing",
     "n": 2
    },
    {
     "step": "no trace in the window",
     "n": 2
    }
   ]
  },
  "moments": {
   "accounts": 18,
   "visits": 53,
   "bands": {
    "night": 0,
    "morning": 12,
    "midday": 2,
    "afternoon": 4,
    "evening": 0
   },
   "weekdays": 16,
   "weekends": 2,
   "activeDays": 2,
   "timeZone": "Europe/London"
  }
 }
];
