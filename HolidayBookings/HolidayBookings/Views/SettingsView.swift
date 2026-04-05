import SwiftUI

struct SettingsView: View {
    @EnvironmentObject var emailService: EmailService
    @EnvironmentObject var bookingStore: BookingStore
    @State private var showClearConfirmation = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Email Accounts") {
                    ForEach(emailService.accounts) { account in
                        HStack {
                            Image(systemName: account.provider.iconName)
                                .foregroundColor(.blue)
                            VStack(alignment: .leading) {
                                Text(account.email)
                                    .font(.subheadline)
                                Text(account.provider.rawValue)
                                    .font(.caption)
                                    .foregroundColor(.secondary)
                            }
                            Spacer()
                            Circle()
                                .fill(account.isConnected ? .green : .red)
                                .frame(width: 8)
                        }
                    }
                    .onDelete { offsets in
                        let accountsToRemove = offsets.map { emailService.accounts[$0] }
                        accountsToRemove.forEach { emailService.removeAccount($0) }
                    }

                    if emailService.accounts.isEmpty {
                        Text("No email accounts connected")
                            .foregroundColor(.secondary)
                            .font(.subheadline)
                    }
                }

                Section("Data") {
                    HStack {
                        Text("Bookings")
                        Spacer()
                        Text("\(bookingStore.bookings.count)")
                            .foregroundColor(.secondary)
                    }
                    HStack {
                        Text("Trips")
                        Spacer()
                        Text("\(bookingStore.trips.count)")
                            .foregroundColor(.secondary)
                    }

                    Button("Clear All Data", role: .destructive) {
                        showClearConfirmation = true
                    }
                }

                Section("About") {
                    HStack {
                        Text("Version")
                        Spacer()
                        Text("1.0.0")
                            .foregroundColor(.secondary)
                    }
                    HStack {
                        Text("Build")
                        Spacer()
                        Text("1")
                            .foregroundColor(.secondary)
                    }
                }

                Section("How It Works") {
                    VStack(alignment: .leading, spacing: 8) {
                        infoRow(icon: "envelope.fill", text: "Connect your email accounts")
                        infoRow(icon: "magnifyingglass", text: "Scan for booking confirmations")
                        infoRow(icon: "list.bullet.rectangle.fill", text: "Organize bookings into trips")
                        infoRow(icon: "exclamationmark.triangle.fill", text: "Get alerts about gaps in your plans")
                    }
                    .padding(.vertical, 4)
                }
            }
            .navigationTitle("Settings")
            .alert("Clear All Data?", isPresented: $showClearConfirmation) {
                Button("Cancel", role: .cancel) {}
                Button("Clear All", role: .destructive) {
                    bookingStore.bookings = []
                    bookingStore.trips = []
                    UserDefaults.standard.removeObject(forKey: "savedBookings")
                    UserDefaults.standard.removeObject(forKey: "savedTrips")
                }
            } message: {
                Text("This will delete all your bookings and trips. This cannot be undone.")
            }
        }
    }

    private func infoRow(icon: String, text: String) -> some View {
        HStack(spacing: 10) {
            Image(systemName: icon)
                .foregroundColor(.blue)
                .frame(width: 24)
            Text(text)
                .font(.subheadline)
        }
    }
}
