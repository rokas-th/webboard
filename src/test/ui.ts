import { START_UI, type UiState } from "../ui/state";

export const uiState = (patch: Partial<UiState> = {}): UiState => ({ ...START_UI, ...patch });
