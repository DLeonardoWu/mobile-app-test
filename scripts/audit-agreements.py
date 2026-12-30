"""核查最近一次本行协议断言的截图正文区。只读统计，不改变执行结果。"""
import json
import os
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
CASES = {"CASE-" + str(n).zfill(3) for n in (10, 52, 53, 71, 77, 78, 80, 81, 82)}


def audit(folder):
    """只核对匹配目标包、已结束的自动报告。"""
    latest = {}
    for path in folder.glob("run-*/meta.json"):
        try:
            meta = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        case = meta.get("caseId")
        if (case not in CASES or meta.get("app") != "cn.gov.pbc.dcep" or
                meta.get("source") != "replay" or not meta.get("finishedAt")):
            continue
        if case not in latest or meta["startedAt"] > latest[case][0]:
            latest[case] = (meta["startedAt"], path.parent)
    for case, (_, run) in sorted(latest.items()):
        steps = json.loads((run / "steps.json").read_text(encoding="utf-8"))
        docs = [s for s in steps if any(a.get("fact") == "document_body" for a in s.get("assertions", []))
                or case == "CASE-052" and s["seq"] in (5, 6) and "打开浙商银行" in s["name"]
                or case == "CASE-082" and s["seq"] == 7 and "快付授权协议" in s["name"]]
        if not docs:
            yield case, run.name, "未执行正文断言"
        for step in docs:
            number = step["seq"]
            images = list((run / "steps").glob(f"{number:02d}-*.png"))
            if len(images) != 1:
                yield case, run.name, number, "缺少唯一截图"
                continue
            with Image.open(images[0]) as shot:
                if shot.size != (1080, 2376):
                    yield case, run.name, number, "分辨率未校准"
                    continue
                # 去掉系统栏、网页工具栏和手势区域。仅报告亮度分布，不作文字推断。
                hist = shot.convert("L").crop((24, 280, 1056, 2150)).histogram()
                darker = sum(hist[:235])
                yield case, run.name, number, step["status"], f"灰度低于 235 的像素 {darker} / {sum(hist)}"


if __name__ == "__main__":
    reports = Path(os.getenv("MTEST_REPORTS_DIR", ROOT / "reports"))
    for row in audit(reports):
        print(*row)
