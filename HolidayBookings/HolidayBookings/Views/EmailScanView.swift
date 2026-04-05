import SwiftUI

struct EmailScanView: View {
    @EnvironmentObject var emailService: EmailService
    @EnvironmentObject var bookingStore: BookingStore
    @State private var showAddAccount = false
    @State private var showScanResults = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 20) {
                    // Connected Accounts
                    accountsSection

                    // Scan Button
                    scanSection

                    // Results
                    if !emailService.discoveredBookings.isEmpty {
                        resultsSection
                    }
                }
                .padding()
            }
            .background(Color(.systemGroupedBackground))
            .navigationTitle("Email Scan")
            .toolbar {
                ToolbarItem(placement: .navigationBarTrailing) {
                    Button(action: { showAddAccount = true }) {
                        Image(systemName: "plus")
                    }
                }
            }
            .sheet(isPresented: $showAddAccount) {
                AddEmailAccountView()
            }
        }
    }

    // MARK: - Accounts Section

    private var accountsSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Email Accounts")
                .font(.headline)

            if emailService.accounts.isEmpty {
                VStack(spacing: 12) {
                    Image(systemName: "envelope.badge.person.crop")
                        .font(.system(size: 40))
                        .foregroundColor(.secondary)
                    Text("No email accounts connected")
                        .font(.subheadline)
                        .foregroundColor(.secondary)
                    Text("Connect your email to automatically find booking confirmations")
                        .font(.caption)
                        .foregroundColor(.secondary)
                        .multilineTextAlignment(.center)

                    Button(action: { showAddAccount = true }) {
                        Label("Connect Email", systemImage: "envelope.fill")
                            .fontWeight(.medium)
                    }
                    .buttonStyle(.borderedProminent)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 20)
            } else {
                ForEach(emailService.accounts) { account in
                    HStack(spacing: 12) {
                        Image(systemName: account.provider.iconName)
                            .font(.title3)
                            .foregroundColor(.blue)
                            .frame(width: 36)

                        VStack(alignment: .leading, spacing: 2) {
                            Text(account.displayName)
                                .font(.subheadline)
                                .fontWeight(.medium)
                            Text(account.email)
                                .font(.caption)
                                .foregroundColor(.secondary)
                            if let lastSync = account.lastSyncDate {
                                Text("Last scan: \(formatDate(lastSync))")
                                    .font(.caption2)
                                    .foregroundColor(.secondary)
                            }
                        }

                        Spacer()

                        Circle()
                            .fill(account.isConnected ? .green : .red)
                            .frame(width: 8, height: 8)
                    }
                    .padding(12)
                    .background(
                        RoundedRectangle(cornerRadius: 10)
                            .fill(Color(.systemBackground))
                            .shadow(color: .black.opacity(0.04), radius: 2, y: 1)
                    )
                    .swipeActions {
                        Button(role: .destructive) {
                            emailService.removeAccount(account)
                        } label: {
                            Label("Remove", systemImage: "trash")
                        }
                    }
                }
            }
        }
    }

    // MARK: - Scan Section

    private var scanSection: some View {
        VStack(spacing: 12) {
            if emailService.isScanning {
                VStack(spacing: 12) {
                    ProgressView(value: emailService.scanProgress)
                        .tint(.blue)
                    Text("Scanning emails for bookings...")
                        .font(.subheadline)
                        .foregroundColor(.secondary)
                }
                .padding()
                .background(
                    RoundedRectangle(cornerRadius: 12)
                        .fill(Color(.systemBackground))
                )
            } else {
                Button(action: {
                    Task {
                        let bookings = await emailService.scanForBookings()
                        if !bookings.isEmpty {
                            showScanResults = true
                        }
                    }
                }) {
                    HStack {
                        Image(systemName: "magnifyingglass")
                        Text("Scan Emails for Bookings")
                            .fontWeight(.medium)
                    }
                    .frame(maxWidth: .infinity)
                    .padding()
                    .background(
                        RoundedRectangle(cornerRadius: 12)
                            .fill(.blue)
                    )
                    .foregroundColor(.white)
                }
                .disabled(emailService.accounts.filter(\.isConnected).isEmpty)
            }

            if let error = emailService.lastError {
                HStack {
                    Image(systemName: "exclamationmark.circle.fill")
                        .foregroundColor(.red)
                    Text(error)
                        .font(.caption)
                        .foregroundColor(.red)
                }
            }
        }
    }

    // MARK: - Results Section

    private var resultsSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Found Bookings")
                    .font(.headline)
                Spacer()
                Button("Import All") {
                    bookingStore.addBookings(emailService.discoveredBookings)
                    emailService.discoveredBookings = []
                }
                .font(.subheadline)
                .fontWeight(.medium)
            }

            ForEach(emailService.discoveredBookings) { booking in
                HStack(spacing: 12) {
                    Image(systemName: booking.type.iconName)
                        .foregroundColor(.blue)
                        .frame(width: 30)

                    VStack(alignment: .leading, spacing: 2) {
                        Text(booking.title)
                            .font(.subheadline)
                            .fontWeight(.medium)
                            .lineLimit(1)
                        Text("\(booking.provider) - \(formatShortDate(booking.startDate))")
                            .font(.caption)
                            .foregroundColor(.secondary)
                    }

                    Spacer()

                    Button(action: {
                        bookingStore.addBooking(booking)
                        emailService.discoveredBookings.removeAll { $0.id == booking.id }
                    }) {
                        Image(systemName: "plus.circle.fill")
                            .foregroundColor(.blue)
                    }
                }
                .padding(12)
                .background(
                    RoundedRectangle(cornerRadius: 10)
                        .fill(Color(.systemBackground))
                        .shadow(color: .black.opacity(0.04), radius: 2, y: 1)
                )
            }
        }
    }

    // MARK: - Helpers

    private func formatDate(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.dateStyle = .medium
        formatter.timeStyle = .short
        return formatter.string(from: date)
    }

    private func formatShortDate(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "MMM d"
        return formatter.string(from: date)
    }
}

// MARK: - Add Email Account View

struct AddEmailAccountView: View {
    @EnvironmentObject var emailService: EmailService
    @Environment(\.dismiss) var dismiss

    @State private var provider: EmailProvider = .gmail
    @State private var email = ""
    @State private var password = ""
    @State private var customHost = ""
    @State private var customPort = "993"
    @State private var isConnecting = false
    @State private var errorMessage: String?

    var body: some View {
        NavigationStack {
            Form {
                Section("Email Provider") {
                    Picker("Provider", selection: $provider) {
                        ForEach(EmailProvider.allCases) { p in
                            Label(p.rawValue, systemImage: p.iconName)
                                .tag(p)
                        }
                    }
                    .pickerStyle(.menu)
                }

                Section("Credentials") {
                    TextField("Email Address", text: $email)
                        .textContentType(.emailAddress)
                        .keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never)

                    SecureField("Password / App Password", text: $password)
                        .textContentType(.password)
                }

                if provider == .gmail {
                    Section {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Gmail requires an App Password")
                                .font(.caption)
                                .fontWeight(.medium)
                            Text("Go to Google Account > Security > 2-Step Verification > App Passwords to generate one.")
                                .font(.caption)
                                .foregroundColor(.secondary)
                        }
                    }
                }

                if provider == .custom {
                    Section("IMAP Settings") {
                        TextField("IMAP Host", text: $customHost)
                            .textInputAutocapitalization(.never)
                        TextField("Port", text: $customPort)
                            .keyboardType(.numberPad)
                    }
                }

                if let error = errorMessage {
                    Section {
                        Text(error)
                            .foregroundColor(.red)
                            .font(.caption)
                    }
                }

                Section {
                    Button(action: connectAccount) {
                        if isConnecting {
                            HStack {
                                ProgressView()
                                Text("Connecting...")
                            }
                        } else {
                            Text("Connect Account")
                                .fontWeight(.medium)
                        }
                    }
                    .disabled(email.isEmpty || password.isEmpty || isConnecting)
                }
            }
            .navigationTitle("Add Email")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
    }

    private func connectAccount() {
        isConnecting = true
        errorMessage = nil

        let account = EmailAccount(
            provider: provider,
            email: email,
            customImapHost: provider == .custom ? customHost : nil,
            customImapPort: provider == .custom ? UInt32(customPort) : nil
        )

        Task {
            do {
                try await emailService.connectAccount(account, password: password)
                emailService.addAccount(account, password: password)
                await MainActor.run { dismiss() }
            } catch {
                await MainActor.run {
                    errorMessage = error.localizedDescription
                    isConnecting = false
                }
            }
        }
    }
}
