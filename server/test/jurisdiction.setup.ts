import { afterAll, beforeAll } from 'vitest';
import { installJurisdictionDouble, removeJurisdictionDouble } from './jurisdiction';

beforeAll(installJurisdictionDouble);
afterAll(removeJurisdictionDouble);
