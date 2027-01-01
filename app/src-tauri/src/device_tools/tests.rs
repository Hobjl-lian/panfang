use super::*;

fn target() -> DeviceTarget {
    DeviceTarget {
        addr: "AB:CD:01:23:45:67".into(),
        connection_generation: 12,
    }
}

#[test]
fn timezone_encodes_quarter_hours_including_negative_and_half_hour_zones() {
    for (offset, encoded) in [
        (-720, -16),
        (-480, 0),
        (-210, 18),
        (0, 32),
        (330, 54),
        (345, 55),
        (480, 64),
        (840, 88),
    ] {
        assert_eq!(timezone_offset(offset), encoded);
    }
}

#[test]
fn target_requires_generation_and_rejects_reconnect_or_other_device() {
    let t = target();
    let live = || {
        Some((
            DevBrand::Xiaomi,
            DeviceLink {
                addr: t.addr.clone(),
                connection_generation: 12,
            },
        ))
    };
    assert!(check_link("abcd01234567", Some(12), live()).is_ok());
    assert_eq!(
        check_link(&t.addr, Some(11), live()).unwrap_err().code,
        "deviceChanged"
    );
    assert_eq!(
        check_link("other", Some(12), live()).unwrap_err().code,
        "deviceChanged"
    );
    assert_eq!(
        check_link(&t.addr, Some(12), None).unwrap_err().code,
        "disconnected"
    );
    assert!(serde_json::from_value::<DeviceTarget>(json!({"addr":"A"})).is_err());
    assert_eq!(
        serde_json::from_value::<DeviceTarget>(
            json!({"addr":t.addr,"connectionGeneration":12,"brand":"vivo"})
        )
        .unwrap(),
        t
    );
}

#[test]
fn capability_matrix_keeps_brand_and_model_restrictions() {
    for (brand, model, music, recording) in [
        (DevBrand::Vivo, "xmws4", false, false),
        (DevBrand::Xiaomi, "xmws3", true, false),
        (DevBrand::Xiaomi, "xmws4", true, true),
        (DevBrand::Xiaomi, "xmw5", true, true),
        (DevBrand::Xiaomi, "xmrw5", true, false),
        (DevBrand::Xiaomi, "xmrw5xring", true, false),
        (DevBrand::Xiaomi, "xmrw6", true, true),
        (DevBrand::Xiaomi, "xmb8", false, false),
        (DevBrand::Xiaomi, "xmb8p", false, false),
        (DevBrand::Xiaomi, "xmb9", false, false),
        (DevBrand::Xiaomi, "xmb9p", false, false),
        (DevBrand::Xiaomi, "xmb10", false, false),
        (DevBrand::Xiaomi, "xmb10nfc", false, false),
        (DevBrand::Xiaomi, "xmb10p", false, false),
        (DevBrand::Xiaomi, "xmb11", false, false),
        (DevBrand::Xiaomi, "xmb11nfc", false, false),
        (DevBrand::Xiaomi, "", false, false),
        (DevBrand::Xiaomi, "unknown", false, false),
        (DevBrand::Xiaomi, "xmws999", false, false),
        (DevBrand::Xiaomi, "xmrw999", false, false),
    ] {
        let v = serde_json::to_value(capabilities(target(), brand, model)).unwrap();
        assert_eq!(v["connectionGeneration"], 12);
        assert_eq!(v["syncTime"]["state"], "available");
        assert_eq!(v["language"]["locales"], json!(LOCALES));
        assert_eq!(v["music"]["state"] == "available", music);
        assert_eq!(v["music"]["upload"], music);
        assert_eq!(v["music"]["playlists"], music);
        assert_eq!(v["music"]["reorder"], false);
        assert_eq!(v["music"]["extensions"], json!(["mp3"]));
        assert_eq!(v["recordings"]["state"] == "available", recording);
        assert_eq!(
            v["deviceLog"]["state"] == "available",
            brand == DevBrand::Xiaomi
        );
        assert_eq!(v["watchfaceFont"]["state"], "unsupported");
        assert_eq!(v["firmware"]["state"], "unverified");
    }
}

#[test]
fn errors_return_only_public_messages() {
    for (raw, code) in [
        ("device not found", "disconnected"),
        ("low storage", "lowStorage"),
        ("timed out", "timeout"),
        ("already in progress", "busy"),
        ("invalid reply", "unknown"),
        ("not supported", "unsupported"),
        ("login required", "loginRequired"),
    ] {
        let err = rpc_error(&format!("{raw} /private/temp/hidden-placeholder"));
        assert_eq!(err.code, code);
        let v = serde_json::to_value(err).unwrap();
        assert_eq!(v.as_object().unwrap().len(), 3);
        assert!(!v.to_string().contains("hidden-placeholder"));
        assert!(!v["message"].as_str().unwrap().is_ascii());
    }
}

#[test]
fn hardware_codes_cover_full_models_and_direct_product_codes() {
    assert_eq!(model_code("miwear.watch.o62cn", "o62"), "xmws4");
    assert_eq!(model_code("miwear.watch.q66tc", "q66"), "xmb11");
    assert_eq!(model_code("miwear.watch.q66tc", ""), "xmb11");
    assert_eq!(model_code("XMWS3", ""), "xmws3");
    assert_eq!(model_code("", "xmrw5xring"), "xmrw5xring");
    assert_eq!(model_code("xmb9p", ""), "xmb9p");
    assert_eq!(model_code("Xiaomi Watch S4", ""), "");
    assert_eq!(model_code("miwear.watch.o65cn", "o65m"), "");
}

#[test]
fn model_cache_requires_both_address_and_physical_connection() {
    let mut link = DeviceLink {
        addr: "cache-test".into(),
        connection_generation: 42,
    };
    *MODEL.lock() = Some((link.clone(), "xmb11".into()));
    assert_eq!(cached_model(&link).as_deref(), Some("xmb11"));
    link.connection_generation += 1;
    assert!(cached_model(&link).is_none());
    link.connection_generation -= 1;
    link.addr = "other".into();
    assert!(cached_model(&link).is_none());
    *MODEL.lock() = None;
}

#[tokio::test]
async fn capabilities_wait_for_short_transfers_but_actions_do_not_queue() {
    let addr = "capabilities-test";
    let held = crate::plugin::device_transfer_lock(addr).lock_owned().await;
    assert_eq!(
        acquire_tool_lock(addr, Tool::Basic).await.unwrap_err().code,
        "busy"
    );
    let pending = acquire_tool_lock(addr, Tool::Capabilities);
    tokio::pin!(pending);
    assert!(
        timeout(Duration::from_millis(20), &mut pending)
            .await
            .is_err()
    );
    drop(held);
    let _guard = timeout(Duration::from_secs(1), pending)
        .await
        .unwrap()
        .unwrap();
}
