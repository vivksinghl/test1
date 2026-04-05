import Foundation

enum EmailProvider: String, Codable, CaseIterable, Identifiable {
    case gmail = "Gmail"
    case outlook = "Outlook"
    case yahoo = "Yahoo"
    case icloud = "iCloud"
    case custom = "Custom IMAP"

    var id: String { rawValue }

    var imapHost: String {
        switch self {
        case .gmail: return "imap.gmail.com"
        case .outlook: return "outlook.office365.com"
        case .yahoo: return "imap.mail.yahoo.com"
        case .icloud: return "imap.mail.me.com"
        case .custom: return ""
        }
    }

    var imapPort: UInt32 {
        return 993
    }

    var iconName: String {
        switch self {
        case .gmail: return "envelope.fill"
        case .outlook: return "envelope.badge.fill"
        case .yahoo: return "envelope.open.fill"
        case .icloud: return "icloud.fill"
        case .custom: return "server.rack"
        }
    }
}

struct EmailAccount: Identifiable, Codable {
    let id: UUID
    var provider: EmailProvider
    var email: String
    var displayName: String
    var isConnected: Bool
    var lastSyncDate: Date?
    var customImapHost: String?
    var customImapPort: UInt32?

    init(
        id: UUID = UUID(),
        provider: EmailProvider,
        email: String,
        displayName: String = "",
        isConnected: Bool = false,
        lastSyncDate: Date? = nil,
        customImapHost: String? = nil,
        customImapPort: UInt32? = nil
    ) {
        self.id = id
        self.provider = provider
        self.email = email
        self.displayName = displayName.isEmpty ? email : displayName
        self.isConnected = isConnected
        self.lastSyncDate = lastSyncDate
        self.customImapHost = customImapHost
        self.customImapPort = customImapPort
    }

    var effectiveImapHost: String {
        if provider == .custom {
            return customImapHost ?? ""
        }
        return provider.imapHost
    }

    var effectiveImapPort: UInt32 {
        if provider == .custom {
            return customImapPort ?? 993
        }
        return provider.imapPort
    }
}
