from jarvis.privacy.ext import Category, PrivacyExtension
from jarvis.telegram import store

PRIVACY = PrivacyExtension(
    category=Category(
        id="telegram_library",
        title="Telegram library",
        description="Channels you chose, the files they suggested, and what Skip taught the filter.",
        warning="Your channel choices, waiting files and the filter's memory are removed. Files you saved "
        "stay in the library folder. This does not sign you out of Telegram; use Sign out for that.",
    ),
    count=store.privacy_count,
    clear=store.privacy_clear,
    # Bound to one Telegram account on this PC.
    tables={"telegram_channel": "transient", "telegram_material": "transient"},
    local_settings=(store.OPTIONS_KEY, store.WAIT_KEY),
)
