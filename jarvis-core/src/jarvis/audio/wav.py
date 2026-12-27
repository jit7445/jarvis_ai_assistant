"""16-bit PCM WAV, the only kind Jarvis reads or writes."""
import os
import wave

import numpy as np


def read(source) -> tuple[int, np.ndarray]:
    """(sample rate, int16 samples), one column per channel when there are several. ValueError for
    anything but 16-bit PCM."""
    try:
        with wave.open(source, "rb") as w:
            if w.getsampwidth() != 2:
                raise ValueError("not 16-bit")
            rate, channels = w.getframerate(), w.getnchannels()
            frames = w.readframes(w.getnframes())
    except (wave.Error, EOFError) as error:
        raise ValueError(str(error)) from None
    audio = np.frombuffer(frames, dtype="<i2").astype(np.int16)
    return rate, audio.reshape(-1, channels) if channels > 1 else audio


def write(target, rate: int, audio: np.ndarray) -> None:
    audio = np.asarray(audio, dtype=np.int16)
    # wave.open takes a str path or a file object, not a Path.
    with wave.open(os.fspath(target) if isinstance(target, os.PathLike) else target, "wb") as w:
        w.setnchannels(1 if audio.ndim == 1 else audio.shape[1])
        w.setsampwidth(2)
        w.setframerate(int(rate))
        w.writeframes(audio.astype("<i2").tobytes())
