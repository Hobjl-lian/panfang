#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum AuthkeyClass {
    ValidHex32,
    Empty,
    BadLen,
    NonHex,
}

impl AuthkeyClass {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::ValidHex32 => "valid_hex32",
            Self::Empty => "empty",
            Self::BadLen => "bad_len",
            Self::NonHex => "non_hex",
        }
    }
}

/// 仅保存可用于诊断的形态统计。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct AuthkeyShape {
    pub class: AuthkeyClass,
    pub byte_len: usize,
    pub trimmed_byte_len: usize,
    pub ascii_only: bool,
    pub base64_like: bool,
}

impl std::fmt::Display for AuthkeyShape {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "class:{} byte_len:{} trimmed_byte_len:{} ascii_only:{} base64_like:{}",
            self.class.as_str(),
            self.byte_len,
            self.trimmed_byte_len,
            self.ascii_only,
            self.base64_like
        )
    }
}

pub(crate) fn analyze(key: &str) -> AuthkeyShape {
    let bytes = key.as_bytes();
    let trimmed = key.trim();
    let class = if trimmed.is_empty() {
        AuthkeyClass::Empty
    } else if bytes.len() != 32 {
        AuthkeyClass::BadLen
    } else if bytes.iter().all(u8::is_ascii_hexdigit) {
        AuthkeyClass::ValidHex32
    } else {
        AuthkeyClass::NonHex
    };
    AuthkeyShape {
        class,
        byte_len: bytes.len(),
        trimmed_byte_len: trimmed.len(),
        ascii_only: key.is_ascii(),
        // 仅统计原始输入是否落在标准或 URL-safe Base64 字符集内。
        base64_like: !bytes.is_empty()
            && bytes.iter().all(|&b| {
                b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'-' | b'_' | b'=')
            }),
    }
}

#[cfg(test)]
mod tests {
    use super::{AuthkeyClass::*, AuthkeyShape, analyze};

    const HEX: &str = "0123456789abcdef0123456789abcdef";

    #[test]
    fn accepts_exact_ascii_hex_in_any_case() {
        for key in [
            HEX,
            &HEX.to_ascii_uppercase(),
            "0123456789aBcDeF0123456789AbCdEf",
        ] {
            assert_eq!(
                analyze(key),
                AuthkeyShape {
                    class: ValidHex32,
                    byte_len: 32,
                    trimmed_byte_len: 32,
                    ascii_only: true,
                    base64_like: true,
                }
            );
        }
    }

    #[test]
    fn distinguishes_missing_and_wrong_length() {
        assert_eq!(analyze("").class, Empty);
        let blank = analyze(" \t\r\n\u{3000}");
        assert_eq!(
            (blank.class, blank.byte_len, blank.trimmed_byte_len),
            (Empty, 7, 0)
        );
        assert!(!blank.ascii_only);
        assert!(!blank.base64_like);

        for len in [31, 33, 64] {
            let shape = analyze(&"0".repeat(len));
            assert_eq!(
                (shape.class, shape.byte_len, shape.trimmed_byte_len),
                (BadLen, len, len)
            );
        }
        for (key, len) in [
            ("Abcdef0123456789-_/+AB", 22),
            ("Abcdef0123456789-_/+AB==", 24),
        ] {
            let shape = analyze(key);
            assert_eq!((shape.class, shape.byte_len), (BadLen, len));
            assert!(shape.ascii_only && shape.base64_like);
        }
    }

    #[test]
    fn distinguishes_non_hex_at_32_bytes() {
        for (key, base64_like) in [
            (format!("g{}", &HEX[1..]), true),
            (format!("{} {}", &HEX[..15], &HEX[16..]), false),
            (format!("0x{}", &HEX[2..]), true),
        ] {
            let shape = analyze(&key);
            assert_eq!((shape.class, shape.byte_len), (NonHex, 32));
            assert!(shape.ascii_only);
            assert_eq!(shape.base64_like, base64_like);
        }
        assert_eq!(analyze(&format!("0x{HEX}")).class, BadLen);

        for key in ["é".repeat(16), "中文".repeat(5) + "ab", "🙂".repeat(8)] {
            let shape = analyze(&key);
            assert_eq!((shape.class, shape.byte_len), (NonHex, 32));
            assert!(!shape.ascii_only);
            assert!(!shape.base64_like);
        }
        assert_eq!(analyze("中文🙂").class, BadLen);
    }

    #[test]
    fn records_trimmed_length_without_accepting_padded_keys() {
        for key in [
            format!(" {HEX}"),
            format!("{HEX}\t"),
            format!("\u{3000}{HEX}\n"),
        ] {
            let shape = analyze(&key);
            assert_eq!(
                (shape.class, shape.byte_len, shape.trimmed_byte_len),
                (BadLen, key.len(), 32)
            );
            assert!(!shape.base64_like);
        }
        let shape = analyze(&format!(" {}", &HEX[1..]));
        assert_eq!(
            (shape.class, shape.byte_len, shape.trimmed_byte_len),
            (NonHex, 32, 31)
        );
    }
}
