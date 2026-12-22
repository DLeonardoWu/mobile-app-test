"""仅在临时目录和模拟 ADB 下验证 AI 试跑与协作页面。"""
import json
import os
from pathlib import Path
from subprocess import Popen, PIPE
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright


def run(page, url):
    page.set_default_timeout(45000)
    expect.set_options(timeout=45000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("dialog", lambda d: d.accept())
    el = page.locator
    click = lambda action: el(f'[data-work="{action}"]').first.click()
    page.goto(url + "/#studio")
    el("#workText").fill("随便测试")
    click("check")
    expect(el("#workPreview")).to_contain_text("需要调整")
    el('[data-work="example"][data-id="1"]').click()
    click("check")
    expect(el("#workPreview")).to_contain_text("软钱包")
    click("start")
    expect(el("#workPreview")).to_contain_text("候选已保存")
    click("report")
    expect(el("main")).to_contain_text("2 张截图")
    el("#shareReport").click()
    expect(el(".work-publish")).to_contain_text("已保存到协作仓库")
    el(".crumb").click()
    click("share")
    assert el("#teamKey").input_value().startswith("AI-")
    el("#teamSave").click()
    click("claim")
    expect(el(".team-item").first).to_contain_text("已领取")
    el('[data-id="reports"]').click()
    el('[data-panel="reports"] details').first.locator("summary").click()
    expect(el('[data-panel="reports"]')).to_contain_text("本机截图 2 张")
    el('[data-id="tasks"]').click()
    click("load")
    click("start")
    expect(el("#workPreview")).to_contain_text("候选已保存")
    expect(el("#workHistory .work-row")).to_have_count(2)
    expect(el('[data-work="candidate"]')).to_have_count(1)
    assert not errors, errors
    print("通过 · 质检、模拟试跑、步骤截图、共享报告、领取任务、复跑去重")


def check(root):
    app = "cn.gov.pbc.dcep"
    data = root / "testdata.yaml"
    state = root / "mock.json"
    def item(key, kind, fields):
        return dict(id=key, kind=kind, app=app, fields=fields, verified=True, env="sit", tags=[])
    data.write_text(json.dumps({"items": [
        item("mobile", "device", dict(serial="mock-1", model="V2133A", screen="1080x2376")),
        item("sample", "account", dict(walletId="1000000000000001", phone="10000000000",
                                      walletLevel="二类", bank="浙商银行", balance="1.00"))
    ]}), encoding="utf8")
    state.write_text('{"studio":true,"screen":"home"}', encoding="utf8")
    env = dict(os.environ, MTEST_TEAM_REMOTE="", MTEST_TEAM_ROLE="admin", MTEST_MEMBER="Local",
               MTEST_ADB=str(Path("scripts/mock-adb.cmd").resolve()), MTEST_MOCK_SERIAL="mock-1",
               MTEST_DATA_FILE=str(data), MTEST_REPORTS_DIR=str(root/"reports"), MTEST_MOCK_STATE=str(state),
               MTEST_ASSETS_DIR=str(Path("assets").resolve()), MTEST_OLLAMA_MODEL="off")
    script = """import {startWeb} from './src/web.ts';
    const {server}=startWeb(0);server.on('listening',()=>console.log(server.address().port));"""
    node = Popen(["node", "--experimental-strip-types", "--no-warnings", "--input-type=module",
                  "-e", script], env=env, stdout=PIPE, text=True)
    try:
        port = int(node.stdout.readline())
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel="msedge", headless=True)
            try:
                run(browser.new_page(), f"http://127.0.0.1:{port}")
            finally:
                browser.close()
    finally:
        node.terminate()
        node.wait()


if __name__ == "__main__":
    with TemporaryDirectory(prefix="mtest-ui-") as folder:
        check(Path(folder))
