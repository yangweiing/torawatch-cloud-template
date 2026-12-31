import sys
from curl_cffi import requests

proxy, url = sys.argv[1], sys.argv[2]
r = requests.get(
    url,
    impersonate="chrome",
    proxies={"http": proxy, "https": proxy},
    headers={"Accept-Language": "ja-JP,ja;q=0.9"},
    timeout=15,
)
sys.stdout.buffer.write(r.text.encode("utf-8") + f"{r.status_code:03d}".encode())
