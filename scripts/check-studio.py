"""仅在临时目录和模拟 ADB 下验证 AI 试跑与协作页面。"""
import json
import os
from pathlib import Path
from subprocess import Popen, PIPE
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright


def run(page, url, endpoint):
    page.set_default_timeout(45000)
    expect.set_options(timeout=45000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("dialog", lambda d: d.accept())
    el = page.locator
    click = lambda action: el(f'[data-work="{action}"]').first.click()
    page.goto(url + "/#studio")
    expect(el("#modelStatus")).to_contain_text("规则模式")
    el("#toggleModel").click()
    el("#modelUrl").fill(endpoint + "/v1")
    el("#modelName").fill("fixture-chat")
    el("#modelKey").fill("invalid-test")
    el("#applyModel").click()
    expect(el("#modelResult")).to_contain_text("401")
    expect(el("#modelKey")).to_have_value("")
    expect(el("#modelStatus")).to_contain_text("规则模式")
    el("#modelKey").fill("fixture-secret")
    el("#applyModel").click()
    expect(el("#modelResult")).to_contain_text("已启用")
    expect(el("#modelKey")).to_have_value("")
    expect(el("#modelNotice")).to_contain_text(endpoint)
    page.set_viewport_size({"width": 385, "height": 830})
    assert el("#modelSettings").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
    page.set_viewport_size({"width": 1366, "height": 850})
    page.reload()
    expect(el("#modelStatus")).to_have_text("API · fixture-chat")
    assert "fixture-secret" not in page.content()
    assert page.evaluate("![localStorage,sessionStorage].some(s=>JSON.stringify(s).includes('fixture-secret'))")
    el("#workText").fill("随便测试")
    click("check")
    expect(el("#workPreview")).to_contain_text("需要调整")
    el('[data-work="example"][data-id="1"]').click()
    click("check")
    expect(el("#workPreview")).to_contain_text("软钱包")
    expect(el("#workPreview")).to_contain_text("API · fixture-chat")
    click("start")
    expect(el("#workPreview")).to_contain_text("候选已保存")
    el("#toggleModel").click()
    el("#localModel").click()
    expect(el("#modelStatus")).to_contain_text("规则模式")
    expect(el("#modelNotice")).to_be_hidden()
    el("#closeModel").click()
    el('[data-work="example"][data-id="3"]').click()
    click("check")
    expect(el("#workPreview")).to_contain_text("卡背显示交易记录")
    expect(el("#workPreview")).to_contain_text("本地规则")
    expect(el("#workHistory")).to_contain_text("API · fixture-chat")
    el('#workHistory [data-work="report"]').first.click()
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
    # 引用只作为编写参考，资金需求不能获得试跑入口。
    el("#workText").fill("检查余额不足时绑卡补足发专属红包，核实领取流水")
    click("check")
    expect(el("#workPreview")).to_contain_text("需要调整")
    expect(el("#workPreview [data-work=start]")).to_have_count(0)
    el("#workPreview .rf-related > summary").click()
    expect(el("#workPreview .rf-hit").first).to_contain_text("CASE-144")
    page.goto(url + "/#assets/references")
    el('[data-ref-example="0"]').click()
    first = el(".rf-hit").first
    expect(first).to_contain_text("CASE-144")
    expect(first).to_contain_text("细化案例")
    expect(first).to_contain_text("复用脚本")
    expect(first).to_contain_text("现场补核")
    expect(first).to_contain_text("无本机自动记录")
    page.set_viewport_size({"width": 390, "height": 844})
    assert first.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
    assert el(".pane-body").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
    page.set_viewport_size({"width": 1366, "height": 850})
    first.locator('[data-ref-entry="selectRecharge"]').click()
    expect(el("#case-script .entry-line")).to_contain_text("function selectRecharge")
    el('[data-pane="detail"]').click()
    el('#relatedScripts > summary').click()
    expect(el('#relatedScripts .rf-hit').first).to_be_visible()
    expect(el('#relatedScripts [data-ref-id="CASE-144"]')).to_have_count(0)
    page.go_back()
    expect(el('.rf-search input')).to_have_value("绑卡钱包余额不足，发专属红包")
    el('.rf-search input').fill('case-072')
    el('.rf-search input').press("Enter")
    expect(el('.rf-hit')).to_have_count(1)
    expect(el('.rf-main')).to_contain_text('CASE-072-PAY')
    el('.rf-search input').fill("蓝牙耳机音质测试")
    el('.rf-search input').press("Enter")
    expect(el('.rf-empty')).to_contain_text("没有足够相关的脚本")
    assert not errors, errors
    print("通过 · 模型设置、密钥清除、API 与本地规则质检、模拟试跑、步骤截图、共享报告、领取任务、复跑去重、脚本检索和源码跳转")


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
    import {createServer} from 'node:http';
    const fixture=createServer((req,res)=>{
        if(req.url!=='/v1/chat/completions'||req.headers.authorization!=='Bearer fixture-secret'){
            res.writeHead(401);res.end();return;
        }
        res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({goals:['my'],gap:''})}}]}));
    });
    fixture.listen(0,'127.0.0.1',()=>{
        const {server}=startWeb(0);
        server.on('listening',()=>console.log(server.address().port,fixture.address().port));
    });"""
    node = Popen(["node", "--experimental-strip-types", "--no-warnings", "--input-type=module",
                  "-e", script], env=env, stdout=PIPE, text=True)
    try:
        port, model_port = map(int, node.stdout.readline().split())
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel="msedge", headless=True)
            try:
                run(browser.new_page(), f"http://127.0.0.1:{port}", f"http://127.0.0.1:{model_port}")
            finally:
                browser.close()
    finally:
        node.terminate()
        node.wait()


if __name__ == "__main__":
    with TemporaryDirectory(prefix="mtest-ui-") as folder:
        check(Path(folder))
