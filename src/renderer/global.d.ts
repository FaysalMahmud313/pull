import type { PullApi } from '../shared/api';

declare global {
  interface Window {
    readonly pull: PullApi;
  }
}
