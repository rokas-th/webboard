import { env } from 'cloudflare:test';

type Binding = 'Room' | 'Space' | 'Directory';
type Restrict = (this: DurableObjectNamespace, jurisdiction: DurableObjectJurisdiction) => DurableObjectNamespace;

const BINDINGS: readonly Binding[] = ['Room', 'Space', 'Directory'];
const PROBE = 'jurisdiction-probe';

const prototype = Object.getPrototypeOf(env.Room) as { jurisdiction: Restrict };
const recorded: string[] = [];
let platform: Restrict | null = null;

function bindingOf(namespace: DurableObjectNamespace): Binding {
  const id = String(namespace.idFromName(PROBE));
  const found = BINDINGS.find((name) => String(env[name].idFromName(PROBE)) === id);
  if (found === undefined) {
    throw new Error('A jurisdiction was asked of a namespace that is not a binding of this server');
  }
  return found;
}

function recordingDouble(this: DurableObjectNamespace, jurisdiction: DurableObjectJurisdiction): DurableObjectNamespace {
  recorded.push(`${bindingOf(this)} ${jurisdiction}`);
  return this;
}

export function installJurisdictionDouble(): void {
  if (platform !== null || prototype.jurisdiction.name === recordingDouble.name) {
    throw new Error('The jurisdiction double is already installed');
  }
  platform = prototype.jurisdiction;
  prototype.jurisdiction = recordingDouble;
}

export function removeJurisdictionDouble(): void {
  if (platform === null) {
    throw new Error('The jurisdiction double is not installed');
  }
  prototype.jurisdiction = platform;
  platform = null;
}

export function takeRecorded(): string[] {
  return recorded.splice(0);
}
