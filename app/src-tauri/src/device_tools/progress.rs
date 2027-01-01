use super::*;

pub(super) const TTL: Duration = Duration::from_secs(30 * 60);
static TASKS: LazyLock<Mutex<HashMap<String, (Instant, DeviceToolProgress)>>> =
    LazyLock::new(Default::default);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DeviceToolProgress {
    addr: String,
    connection_generation: u64,
    task_id: String,
    kind: &'static str,
    phase: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    progress: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    transferred_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    total_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<ToolError>,
}

#[derive(Clone)]
pub(super) struct Task {
    window: WebviewWindow,
    id: String,
}

impl Task {
    pub(super) fn id(&self) -> String {
        self.id.clone()
    }
    pub(super) fn resume(window: WebviewWindow, id: String) -> Self {
        Self { window, id }
    }
    pub(super) fn begin(
        window: WebviewWindow,
        target: &DeviceTarget,
        id: String,
        kind: &'static str,
    ) -> Result<Self> {
        if id.trim().is_empty() || id.len() > 128 || id.chars().any(char::is_control) {
            return Err(rejected("任务编号无效，请重新操作"));
        }
        let initial = DeviceToolProgress {
            addr: target.addr.clone(),
            connection_generation: target.connection_generation,
            task_id: id.clone(),
            kind,
            phase: "preparing",
            progress: None,
            transferred_bytes: None,
            total_bytes: None,
            error: None,
        };
        {
            let mut tasks = TASKS.lock();
            tasks.retain(|_, (time, _)| time.elapsed() < TTL);
            if tasks.contains_key(&id) {
                return Err(busy());
            }
            tasks.insert(id.clone(), (Instant::now(), initial.clone()));
        }
        let _ = window.emit("device-tool-progress", initial);
        Ok(Self { window, id })
    }

    fn update(
        &self,
        phase: &'static str,
        fraction: Option<f64>,
        size: Option<u64>,
        error: Option<ToolError>,
    ) {
        let payload = {
            let mut tasks = TASKS.lock();
            let Some((at, p)) = tasks.get_mut(&self.id) else {
                return;
            };
            if phase == "transferring" && !matches!(p.phase, "waitingDevice" | "transferring") {
                return;
            }
            let fraction = fraction.map(|v| v.clamp(0., 1.));
            if phase == "transferring"
                && p.phase == phase
                && at.elapsed() < Duration::from_millis(120)
                && fraction != Some(1.)
            {
                return;
            }
            *at = Instant::now();
            p.phase = phase;
            p.total_bytes = size.or(p.total_bytes);
            p.progress = fraction;
            p.transferred_bytes = p
                .total_bytes
                .zip(fraction)
                .map(|(n, f)| (n as f64 * f) as u64);
            p.error = error;
            p.clone()
        };
        let _ = self.window.emit("device-tool-progress", payload);
    }

    pub(super) fn phase(&self, phase: &'static str, size: Option<u64>) {
        let fraction = matches!(phase, "verifying" | "readyToSave" | "completed").then_some(1.);
        self.update(phase, fraction, size, None);
    }
    pub(super) fn transfer(&self, v: &Value) {
        self.update("transferring", v["progress"].as_f64(), None, None)
    }
    pub(super) fn finish<T>(&self, result: Result<T>, phase: &'static str) -> Result<T> {
        match &result {
            Ok(_) => self.phase(phase, None),
            Err(e) => self.update("failed", None, None, Some(e.clone())),
        }
        result
    }
}

#[tauri::command]
pub(crate) fn device_tool_task_status(
    window: WebviewWindow,
    task_id: String,
) -> Result<Option<DeviceToolProgress>> {
    require_main(&window)?;
    Ok(TASKS
        .lock()
        .get(&task_id)
        .filter(|(at, _)| at.elapsed() < TTL)
        .map(|(_, p)| p.clone()))
}
