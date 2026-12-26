import sys

if getattr(sys, "frozen", False) and sys.argv[1:] == ["--check-packaged-imports"]:
    from faster_whisper import WhisperModel
    from telethon import TelegramClient

    print(f"Frozen imports: {TelegramClient.__name__}, {WhisperModel.__name__}")
else:
    from jarvis.main import main

    main()
