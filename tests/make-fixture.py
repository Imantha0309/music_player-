import math, os, wave

path = os.path.join(os.path.dirname(__file__), "fixtures", "tiny-song.mp3")
rate = 8000
seconds = 3
with wave.open(path, "wb") as w:
    w.setnchannels(1)
    w.setsampwidth(1)
    w.setframerate(rate)
    frames = bytearray()
    for i in range(rate * seconds):
        value = 128 + int(58 * math.sin(2 * math.pi * 440 * i / rate))
        frames.append(value)
    w.writeframes(bytes(frames))
print(path)
