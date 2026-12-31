import sys

if getattr(sys, "frozen", False) and sys.argv[1:] == ["--check-packaged-imports"]:
    from faster_whisper import WhisperModel
    from telethon import TelegramClient

    from jarvis.ext_modules import discovery_counts

    counts = discovery_counts()
    print(f"Frozen imports: {TelegramClient.__name__}, {WhisperModel.__name__}")
    print(f"Drop-in modules found: {counts}")
    if missing := [name for name, count in counts.items() if count == 0]:
        raise SystemExit(
            f"Packaged build is missing drop-in modules in {missing}; "
            "freeze with --collect-submodules jarvis or their routes will answer 404."
        )
elif sys.argv[1:2] == ["--antigravity-gate"]:  # started by Antigravity before each of its tool calls
    from jarvis.antigravity_gate import main as gate

    gate(sys.argv[2:])
else:
    from jarvis.main import main

    main()
