import SwiftUI

struct BookingDetailView: View {
    @EnvironmentObject var bookingStore: BookingStore
    let booking: Booking
    @State private var showEditSheet = false

    var body: some View {
        ScrollView {
            VStack(spacing: 20) {
                // Header
                VStack(spacing: 12) {
                    Image(systemName: booking.type.iconName)
                        .font(.system(size: 40))
                        .foregroundColor(.white)
                        .frame(width: 80, height: 80)
                        .background(Circle().fill(.blue.gradient))

                    Text(booking.title)
                        .font(.title2)
                        .fontWeight(.bold)
                        .multilineTextAlignment(.center)

                    Text(booking.type.rawValue)
                        .font(.subheadline)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 4)
                        .background(Capsule().fill(.blue.opacity(0.1)))
                        .foregroundColor(.blue)
                }
                .padding(.top)

                // Details Card
                VStack(spacing: 0) {
                    if !booking.provider.isEmpty {
                        detailRow(icon: "building.2", title: "Provider", value: booking.provider)
                        Divider().padding(.leading, 44)
                    }

                    if !booking.confirmationCode.isEmpty {
                        detailRow(icon: "number", title: "Confirmation", value: booking.confirmationCode, isCopyable: true)
                        Divider().padding(.leading, 44)
                    }

                    detailRow(icon: "calendar", title: "Start", value: formatDateTime(booking.startDate))
                    Divider().padding(.leading, 44)

                    detailRow(icon: "calendar.badge.checkmark", title: "End", value: formatDateTime(booking.endDate))

                    if !booking.location.isEmpty {
                        Divider().padding(.leading, 44)
                        detailRow(icon: "mappin.and.ellipse", title: "Location", value: booking.location)
                    }
                }
                .background(
                    RoundedRectangle(cornerRadius: 12)
                        .fill(Color(.systemBackground))
                        .shadow(color: .black.opacity(0.05), radius: 4, y: 2)
                )

                // Email Source
                if booking.isFromEmail {
                    VStack(alignment: .leading, spacing: 8) {
                        Label("Imported from Email", systemImage: "envelope.fill")
                            .font(.subheadline)
                            .fontWeight(.medium)

                        if let subject = booking.emailSubject {
                            Text(subject)
                                .font(.caption)
                                .foregroundColor(.secondary)
                        }

                        if let emailDate = booking.emailDate {
                            Text("Received: \(formatDateTime(emailDate))")
                                .font(.caption)
                                .foregroundColor(.secondary)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding()
                    .background(
                        RoundedRectangle(cornerRadius: 12)
                            .fill(Color(.systemGray6))
                    )
                }

                // Notes
                if !booking.notes.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Notes")
                            .font(.subheadline)
                            .fontWeight(.medium)
                        Text(booking.notes)
                            .font(.body)
                            .foregroundColor(.secondary)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding()
                    .background(
                        RoundedRectangle(cornerRadius: 12)
                            .fill(Color(.systemBackground))
                            .shadow(color: .black.opacity(0.05), radius: 4, y: 2)
                    )
                }
            }
            .padding()
        }
        .background(Color(.systemGroupedBackground))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .navigationBarTrailing) {
                Button("Edit") { showEditSheet = true }
            }
        }
        .sheet(isPresented: $showEditSheet) {
            EditBookingView(booking: booking)
        }
    }

    private func detailRow(icon: String, title: String, value: String, isCopyable: Bool = false) -> some View {
        HStack(spacing: 12) {
            Image(systemName: icon)
                .foregroundColor(.blue)
                .frame(width: 24)

            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.caption)
                    .foregroundColor(.secondary)
                Text(value)
                    .font(.subheadline)
            }

            Spacer()

            if isCopyable {
                Button(action: {
                    UIPasteboard.general.string = value
                }) {
                    Image(systemName: "doc.on.doc")
                        .font(.caption)
                        .foregroundColor(.blue)
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
    }

    private func formatDateTime(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.dateStyle = .medium
        formatter.timeStyle = .short
        return formatter.string(from: date)
    }
}
