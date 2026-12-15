"""读取细化表。提取编目和结构化验收条件，排除历史实测附注与敏感数据。"""
from hashlib import sha256
import json
from pathlib import Path
import re
import sys

from openpyxl import load_workbook


def specification(cell, line):
    # 可行性分级后有历史真机记录，只从前面的固定字段取单行。
    body = str(cell).split("【可行性】", 1)[0]
    body = re.sub(r"需党费机构账号（如[^）]+）", "需党费机构测试账号", body)
    body = re.sub(r"(?<=密码) *\d{6,}|(?<=验证码) *\d{6,}", "（按测试数据配置）", body)

    def field(label):
        hits = re.findall(r"^" + re.escape(label) + r"([^\r\n]+)", body, re.MULTILINE)
        if len(hits) != 1 or not hits[0].strip():
            raise ValueError(f"第 {line} 行缺失或重复字段 {label}")
        return hits[0].strip()

    parts = re.split(r"(?:^|\s+)(\d+)[)）]\s*", field("【步骤】"))
    steps = [s.strip() for s in parts[2::2]]
    if (parts[0] or not steps or not all(steps) or
            list(map(int, parts[1::2])) != list(range(1, len(steps) + 1))):
        raise ValueError(f"第 {line} 行步骤未按序排列")
    values = dict(prerequisite=field("【前置】"), entry=field("【入口】"),
                  steps=steps, expected=field("断言："))
    if "【注意】" in body:
        values["caution"] = field("【注意】")
    raw = json.dumps(values, ensure_ascii=False)
    if re.search(r"\d{5,}|[a-zA-Z]+[0-9]{3,}|(?:密码|验证码|口令)\s*[:：=]?\s*[a-zA-Z0-9@!#$%._-]{3,}", raw):
        raise ValueError(f"第 {line} 行验收条件可能包含测试数据，请先脱敏")
    return values


def catalog(path):
    book = load_workbook(path, read_only=True, data_only=False)
    try:
        rows = book["测试用例"].values
        header = next(rows)
        for index, label in {0: "序号", 2: "二级菜单", 3: "三级菜单", 7: "优先级", 8: "案例名称", 9: "推进批次", 10: "细化步骤"}.items():
            if not str(header[index]).startswith(label):
                raise ValueError(f"第 {index+1} 列不是 {label}")
        items = []
        seen = set()
        for line, row in enumerate(rows, 2):
            if not any(row):
                continue
            number = row[0]
            grade = re.search(r"【可行性】\s*([ABCD])\b", str(row[10]))
            if type(number) is not int or number <= 0 or number in seen or not grade:
                raise ValueError(f"第 {line} 行序号重复、无效或缺少分级")
            seen.add(number)
            fields = [str(row[i] or "").strip() for i in (2, 3, 7, 8, 9)]
            if any(v.startswith("=") or re.search(r"\d{5,}", v) for v in fields) or not all(fields[i] for i in (0, 2, 3, 4)):
                raise ValueError(f"第 {line} 行的编目字段缺失或可能包含敏感数据")
            module, feature, priority, title, batch = fields
            items.append(dict(number=number, line=line, module=module, feature=feature, priority=priority,
                              title=title, batch=batch, grade=grade[1], **specification(row[10], line)))
        if not items or seen != set(range(1, len(items)+1)):
            raise ValueError("序号不连续，请检查漏行")
        return items
    finally:
        book.close()


if __name__ == "__main__":
    source = Path(sys.argv[1])
    items = catalog(source)
    digest = sha256(source.read_bytes()).hexdigest()
    out = Path(__file__).resolve().parents[1] / "assets/apps/cn.gov.pbc.dcep/catalog.json"
    lines = ",\n".join(json.dumps(item, ensure_ascii=False, separators=(",", ":")) for item in items)
    out.write_text('{"sha256":"' + digest + '","items":[\n' + lines + '\n]}\n', encoding="utf-8")
    print(f"测试用例 {len(items)} 条，SHA-256 {digest}")
