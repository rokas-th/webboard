#include <stdint.h>

#pragma clang assume_nonnull begin

typedef void (*ss_callback)(void *_Nullable context, const char *json);

void ss_ping(const char *text, void *_Nullable context, ss_callback callback);
void ss_products(const char *ids, void *_Nullable context, ss_callback callback);
void ss_purchase(const char *id, const char *_Nullable account_token, void *ui, void *_Nullable context, ss_callback callback);
void ss_entitlements(void *_Nullable context, ss_callback callback);
void ss_status(const char *ids, void *_Nullable context, ss_callback callback);
void ss_restore(void *_Nullable context, ss_callback callback);
void ss_finish(uint64_t transaction_id, void *_Nullable context, ss_callback callback);
void ss_manage(void *ui, void *_Nullable context, ss_callback callback);
void ss_listen(void *_Nullable context, ss_callback callback);

#pragma clang assume_nonnull end
