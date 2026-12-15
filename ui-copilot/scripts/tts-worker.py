#!/usr/bin/env python3
"""常驻的合成工人。

为什么不是"一句一个进程"：edge-tts 每次冷启动要 import 一整套 asyncio/aiohttp，
实测**一句 6 个字也要 2.9 秒**才出声——其中绝大部分是启动开销，不是合成。
人等你回话，等的是"她开口"，不是"她说完"，这 2.9 秒全白花了。

所以：进程常驻，任务从 stdin 一行一个进来，合成完在 stdout 报一行回去。
Node 那边一启动就把整段回复的所有句子都灌进来，这里并发跑，先完成先报。

协议（两个方向都是 JSON Lines）：
  收：{"id": "0", "text": "...", "voice": "zh-CN-XiaoxiaoNeural", "pitch": "-6Hz", "rate": "-4%", "out": "/tmp/x/000.mp3"}
  发：{"id": "0", "ok": true, "ms": 412}
     {"id": "0", "ok": false, "err": "..."}

两条纪律：
一、**永远不 exit**。一句失败只报错，不崩——崩了整段声音就没了。
二、**按 id 报，不按顺序报**。顺序由 Node 那边排，这里只管尽快做完。
"""
import asyncio
import json
import sys

import edge_tts

# 并发 2：实测 3 个以上会被对面限流（第 4 个要等十几秒），2 个最稳。
SEM = asyncio.Semaphore(2)


async def one(job: dict) -> None:
    async with SEM:
        loop = asyncio.get_running_loop()
        started = loop.time()
        try:
            communicate = edge_tts.Communicate(
                job["text"],
                job["voice"],
                rate=job.get("rate", "+0%"),
                pitch=job.get("pitch", "+0Hz"),
            )
            await communicate.save(job["out"])
            ms = int((loop.time() - started) * 1000)
            print(json.dumps({"id": job["id"], "ok": True, "ms": ms}), flush=True)
        except Exception as error:  # noqa: BLE001 —— 一句失败不许拖垮整段
            print(json.dumps({"id": job["id"], "ok": False, "err": str(error)[:200]}), flush=True)


async def main() -> None:
    loop = asyncio.get_running_loop()
    tasks = []
    while True:
        line = await loop.run_in_executor(None, sys.stdin.readline)
        if not line:
            break
        line = line.strip()
        if not line:
            continue
        try:
            job = json.loads(line)
        except Exception:  # noqa: BLE001 —— 坏行丢掉，继续听
            continue
        tasks.append(asyncio.create_task(one(job)))
    if tasks:
        await asyncio.gather(*tasks)


if __name__ == "__main__":
    asyncio.run(main())
