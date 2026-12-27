import sys

if getattr(sys, "frozen", False) and sys.argv[1:] == ["--check-packaged-imports"]:
    from faster_whisper import WhisperModel
    from telethon import TelegramClient

    print(f"Frozen imports: {TelegramClient.__name__}, {WhisperModel.__name__}")
elif sys.argv[1:2] == ["--antigravity-gate"]:  # started by Antigravity before each of its tool calls
    from jarvis.antigravity_gate import main as gate

    gate(sys.argv[2:])
else:
    from jarvis.main import main

    main()
