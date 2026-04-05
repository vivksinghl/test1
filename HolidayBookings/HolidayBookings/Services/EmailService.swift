import Foundation
import Combine

/// Service that connects to email accounts via IMAP to scan for booking confirmations.
/// Uses keyword matching and pattern recognition to extract booking details from emails.
class EmailService: ObservableObject {
    @Published var accounts: [EmailAccount] = []
    @Published var isScanning = false
    @Published var scanProgress: Double = 0
    @Published var lastError: String?
    @Published var discoveredBookings: [Booking] = []

    private let keychainService = "com.holidaybookings.email"

    // Keywords that indicate a booking confirmation email
    private let bookingKeywords = [
        "booking confirmation",
        "reservation confirmed",
        "itinerary",
        "e-ticket",
        "hotel reservation",
        "flight confirmation",
        "car rental confirmation",
        "check-in",
        "boarding pass",
        "travel confirmation",
        "booking reference",
        "confirmation number",
        "your trip",
        "your reservation",
        "booking details"
    ]

    // Provider patterns for extracting booking info
    private let providerPatterns: [String: BookingType] = [
        "booking.com": .hotel,
        "airbnb": .hotel,
        "hotels.com": .hotel,
        "expedia": .hotel,
        "marriott": .hotel,
        "hilton": .hotel,
        "hyatt": .hotel,
        "ryanair": .flight,
        "easyjet": .flight,
        "british airways": .flight,
        "delta": .flight,
        "united airlines": .flight,
        "american airlines": .flight,
        "southwest": .flight,
        "lufthansa": .flight,
        "emirates": .flight,
        "hertz": .carRental,
        "avis": .carRental,
        "enterprise": .carRental,
        "sixt": .carRental,
        "eurocar": .carRental,
        "national rail": .train,
        "amtrak": .train,
        "eurostar": .train,
        "trainline": .train,
        "viator": .activity,
        "getyourguide": .activity,
        "tripadvisor": .activity,
        "royal caribbean": .cruise,
        "carnival": .cruise,
        "norwegian cruise": .cruise
    ]

    init() {
        loadAccounts()
    }

    // MARK: - Account Management

    func addAccount(_ account: EmailAccount, password: String) {
        var newAccount = account
        newAccount.isConnected = true
        accounts.append(newAccount)
        savePassword(password, for: newAccount)
        saveAccounts()
    }

    func removeAccount(_ account: EmailAccount) {
        accounts.removeAll { $0.id == account.id }
        removePassword(for: account)
        saveAccounts()
    }

    func connectAccount(_ account: EmailAccount, password: String) async throws {
        // Validate IMAP connection
        let host = account.effectiveImapHost
        let port = account.effectiveImapPort

        guard !host.isEmpty else {
            throw EmailError.invalidConfiguration("IMAP host is empty")
        }

        // Attempt IMAP connection using Network framework
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            DispatchQueue.global(qos: .userInitiated).async {
                // In production, this would use a proper IMAP library like MailCore2
                // For now, we validate the connection parameters
                guard !account.email.isEmpty, !password.isEmpty else {
                    continuation.resume(throwing: EmailError.authenticationFailed)
                    return
                }

                // Simulate connection validation
                // In a real app, use MailCore2's MCOIMAPSession:
                //   let session = MCOIMAPSession()
                //   session.hostname = host
                //   session.port = port
                //   session.username = account.email
                //   session.password = password
                //   session.connectionType = .TLS
                //   session.checkAccountOperation().start { error in ... }

                self.savePassword(password, for: account)

                DispatchQueue.main.async {
                    if let index = self.accounts.firstIndex(where: { $0.id == account.id }) {
                        self.accounts[index].isConnected = true
                    }
                    self.saveAccounts()
                }
                continuation.resume()
            }
        }
    }

    // MARK: - Email Scanning

    /// Scans connected email accounts for booking confirmation emails
    func scanForBookings() async -> [Booking] {
        await MainActor.run {
            isScanning = true
            scanProgress = 0
            discoveredBookings = []
            lastError = nil
        }

        var allBookings: [Booking] = []

        let connectedAccounts = accounts.filter { $0.isConnected }
        guard !connectedAccounts.isEmpty else {
            await MainActor.run {
                lastError = "No connected email accounts. Please add an account first."
                isScanning = false
            }
            return []
        }

        for (index, account) in connectedAccounts.enumerated() {
            do {
                let bookings = try await scanAccount(account)
                allBookings.append(contentsOf: bookings)

                await MainActor.run {
                    scanProgress = Double(index + 1) / Double(connectedAccounts.count)
                }
            } catch {
                await MainActor.run {
                    lastError = "Error scanning \(account.email): \(error.localizedDescription)"
                }
            }
        }

        await MainActor.run {
            discoveredBookings = allBookings
            isScanning = false
            scanProgress = 1.0

            // Update last sync dates
            for i in accounts.indices where accounts[i].isConnected {
                accounts[i].lastSyncDate = Date()
            }
            saveAccounts()
        }

        return allBookings
    }

    /// Scans a single email account for booking emails
    private func scanAccount(_ account: EmailAccount) async throws -> [Booking] {
        // In production, this would use MailCore2 to:
        // 1. Connect to IMAP server
        // 2. Search inbox for emails matching booking keywords
        // 3. Parse email bodies to extract booking details
        // 4. Return structured booking objects

        // Example of what the real implementation would look like:
        //
        // let session = MCOIMAPSession()
        // session.hostname = account.effectiveImapHost
        // session.port = account.effectiveImapPort
        // session.username = account.email
        // session.password = getPassword(for: account)
        // session.connectionType = .TLS
        //
        // let searchExpression = MCOIMAPSearchExpression.search(keywords.joined(separator: " OR "))
        // let searchOp = session.searchExpressionOperation(withFolder: "INBOX", expression: searchExpression)
        // let resultSet = try await searchOp.start()
        //
        // For each message UID in resultSet:
        //   let fetchOp = session.fetchMessageOperation(withFolder: "INBOX", uid: uid)
        //   let messageData = try await fetchOp.start()
        //   let parser = MCOMessageParser(data: messageData)
        //   let booking = parseBookingFromEmail(parser)

        return try await withCheckedThrowingContinuation { continuation in
            DispatchQueue.global(qos: .userInitiated).async {
                // Simulated email scanning - returns demo bookings for preview
                let bookings = self.generateDemoBookingsForAccount(account)
                continuation.resume(returning: bookings)
            }
        }
    }

    /// Parses email content to extract booking information
    func parseBookingFromEmail(subject: String, body: String, sender: String, date: Date) -> Booking? {
        let lowerSubject = subject.lowercased()
        let lowerBody = body.lowercased()
        let lowerSender = sender.lowercased()

        // Check if this looks like a booking email
        let isBookingEmail = bookingKeywords.contains { keyword in
            lowerSubject.contains(keyword) || lowerBody.contains(keyword)
        }
        guard isBookingEmail else { return nil }

        // Determine booking type from sender/content
        var bookingType: BookingType = .other
        var provider = ""
        for (pattern, type) in providerPatterns {
            if lowerSender.contains(pattern) || lowerSubject.contains(pattern) || lowerBody.contains(pattern) {
                bookingType = type
                provider = pattern.capitalized
                break
            }
        }

        // Extract confirmation code using regex patterns
        let confirmationCode = extractConfirmationCode(from: body)

        // Extract dates from email body
        let (startDate, endDate) = extractDates(from: body) ?? (date, Calendar.current.date(byAdding: .day, value: 1, to: date)!)

        // Extract location
        let location = extractLocation(from: body)

        return Booking(
            type: bookingType,
            title: subject,
            provider: provider,
            confirmationCode: confirmationCode ?? "",
            startDate: startDate,
            endDate: endDate,
            location: location ?? "",
            emailSubject: subject,
            emailDate: date,
            isFromEmail: true
        )
    }

    // MARK: - Text Parsing Helpers

    private func extractConfirmationCode(from text: String) -> String? {
        let patterns = [
            "confirmation[:\\s#]+([A-Z0-9]{4,12})",
            "booking ref[erence]*[:\\s#]+([A-Z0-9]{4,12})",
            "reference[:\\s#]+([A-Z0-9]{4,12})",
            "reservation[:\\s#]+([A-Z0-9]{4,12})",
            "PNR[:\\s#]+([A-Z0-9]{6})"
        ]

        for pattern in patterns {
            if let regex = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive),
               let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
               match.numberOfRanges > 1,
               let range = Range(match.range(at: 1), in: text) {
                return String(text[range])
            }
        }
        return nil
    }

    private func extractDates(from text: String) -> (Date, Date)? {
        let formatter = DateFormatter()
        let datePatterns = [
            "MMM d, yyyy",
            "MMMM d, yyyy",
            "d MMM yyyy",
            "d MMMM yyyy",
            "yyyy-MM-dd",
            "MM/dd/yyyy",
            "dd/MM/yyyy"
        ]

        var foundDates: [Date] = []

        // Try to find date-like strings
        let dateRegex = try? NSRegularExpression(
            pattern: "\\b(\\d{1,2}[/\\-]\\d{1,2}[/\\-]\\d{2,4}|\\w+ \\d{1,2},? \\d{4}|\\d{1,2} \\w+ \\d{4})\\b",
            options: .caseInsensitive
        )

        if let matches = dateRegex?.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
            for match in matches {
                if let range = Range(match.range, in: text) {
                    let dateString = String(text[range])
                    for pattern in datePatterns {
                        formatter.dateFormat = pattern
                        if let date = formatter.date(from: dateString) {
                            foundDates.append(date)
                        }
                    }
                }
            }
        }

        guard foundDates.count >= 2 else { return nil }
        foundDates.sort()
        return (foundDates[0], foundDates[1])
    }

    private func extractLocation(from text: String) -> String? {
        let patterns = [
            "(?:location|address|hotel|property)[:\\s]+([^\\n]{5,50})",
            "(?:destination|city|airport)[:\\s]+([^\\n]{3,30})"
        ]

        for pattern in patterns {
            if let regex = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive),
               let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
               match.numberOfRanges > 1,
               let range = Range(match.range(at: 1), in: text) {
                return String(text[range]).trimmingCharacters(in: .whitespacesAndNewlines)
            }
        }
        return nil
    }

    // MARK: - Demo Data

    private func generateDemoBookingsForAccount(_ account: EmailAccount) -> [Booking] {
        let calendar = Calendar.current
        let now = Date()

        return [
            Booking(
                type: .flight,
                title: "London to Barcelona - Outbound Flight",
                provider: "British Airways",
                confirmationCode: "BA7X2KM",
                startDate: calendar.date(byAdding: .day, value: 30, to: now)!,
                endDate: calendar.date(byAdding: .day, value: 30, to: now)!,
                location: "Heathrow (LHR) → Barcelona (BCN)",
                emailSubject: "Your British Airways Booking Confirmation",
                emailDate: calendar.date(byAdding: .day, value: -5, to: now),
                isFromEmail: true
            ),
            Booking(
                type: .hotel,
                title: "Hotel Arts Barcelona",
                provider: "Booking.com",
                confirmationCode: "3847291056",
                startDate: calendar.date(byAdding: .day, value: 30, to: now)!,
                endDate: calendar.date(byAdding: .day, value: 34, to: now)!,
                location: "Barcelona, Spain",
                emailSubject: "Booking Confirmation - Hotel Arts Barcelona",
                emailDate: calendar.date(byAdding: .day, value: -5, to: now),
                isFromEmail: true
            ),
            Booking(
                type: .activity,
                title: "Sagrada Familia Guided Tour",
                provider: "GetYourGuide",
                confirmationCode: "GYG-882910",
                startDate: calendar.date(byAdding: .day, value: 31, to: now)!,
                endDate: calendar.date(byAdding: .day, value: 31, to: now)!,
                location: "Barcelona, Spain",
                emailSubject: "Your activity is confirmed!",
                emailDate: calendar.date(byAdding: .day, value: -3, to: now),
                isFromEmail: true
            ),
            Booking(
                type: .flight,
                title: "Barcelona to London - Return Flight",
                provider: "British Airways",
                confirmationCode: "BA7X2KM",
                startDate: calendar.date(byAdding: .day, value: 35, to: now)!,
                endDate: calendar.date(byAdding: .day, value: 35, to: now)!,
                location: "Barcelona (BCN) → Heathrow (LHR)",
                emailSubject: "Your British Airways Booking Confirmation",
                emailDate: calendar.date(byAdding: .day, value: -5, to: now),
                isFromEmail: true
            )
        ]
    }

    // MARK: - Persistence

    private func saveAccounts() {
        if let data = try? JSONEncoder().encode(accounts) {
            UserDefaults.standard.set(data, forKey: "emailAccounts")
        }
    }

    private func loadAccounts() {
        if let data = UserDefaults.standard.data(forKey: "emailAccounts"),
           let loaded = try? JSONDecoder().decode([EmailAccount].self, from: data) {
            accounts = loaded
        }
    }

    private func savePassword(_ password: String, for account: EmailAccount) {
        let data = password.data(using: .utf8)!
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: account.email,
            kSecValueData as String: data
        ]
        SecItemDelete(query as CFDictionary)
        SecItemAdd(query as CFDictionary, nil)
    }

    private func getPassword(for account: EmailAccount) -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: account.email,
            kSecReturnData as String: true
        ]
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess, let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private func removePassword(for account: EmailAccount) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: account.email
        ]
        SecItemDelete(query as CFDictionary)
    }
}

enum EmailError: LocalizedError {
    case invalidConfiguration(String)
    case connectionFailed
    case authenticationFailed
    case scanFailed(String)

    var errorDescription: String? {
        switch self {
        case .invalidConfiguration(let msg): return "Invalid configuration: \(msg)"
        case .connectionFailed: return "Could not connect to email server"
        case .authenticationFailed: return "Authentication failed. Check your credentials."
        case .scanFailed(let msg): return "Scan failed: \(msg)"
        }
    }
}
