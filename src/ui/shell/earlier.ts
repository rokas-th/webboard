import type { EarlierPlans } from "../../store/registry";
import { T } from "../../text";

export const earlierText = (e: EarlierPlans): string => T.shell.earlier(e.count);
