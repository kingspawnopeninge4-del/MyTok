import { useSyncExternalStore } from 'react';

let current: string | null = null;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// Shows a creator's profile on top of whatever screen is open
export function openProfile(userId: string) {
  current = userId;
  emit();
}

export function closeProfile() {
  current = null;
  emit();
}

export function useProfileTarget(): string | null {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => current
  );
}