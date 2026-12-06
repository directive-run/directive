import { createSystem } from '@directive-run/core';
import { type HistoryOptions, history } from '@directive-run/core/history';
import { counter } from './counter';

const opts: HistoryOptions = { maxSnapshots: 5 };
export const system = createSystem({ module: counter, history: history() });
