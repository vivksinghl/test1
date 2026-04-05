import SwiftUI

struct EditBookingView: View {
    @EnvironmentObject var bookingStore: BookingStore
    @Environment(\.dismiss) var dismiss

    let booking: Booking

    @State private var type: BookingType
    @State private var title: String
    @State private var provider: String
    @State private var confirmationCode: String
    @State private var startDate: Date
    @State private var endDate: Date
    @State private var location: String
    @State private var notes: String

    init(booking: Booking) {
        self.booking = booking
        _type = State(initialValue: booking.type)
        _title = State(initialValue: booking.title)
        _provider = State(initialValue: booking.provider)
        _confirmationCode = State(initialValue: booking.confirmationCode)
        _startDate = State(initialValue: booking.startDate)
        _endDate = State(initialValue: booking.endDate)
        _location = State(initialValue: booking.location)
        _notes = State(initialValue: booking.notes)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Booking Type") {
                    Picker("Type", selection: $type) {
                        ForEach(BookingType.allCases) { bookingType in
                            Label(bookingType.rawValue, systemImage: bookingType.iconName)
                                .tag(bookingType)
                        }
                    }
                }

                Section("Details") {
                    TextField("Title", text: $title)
                    TextField("Provider", text: $provider)
                    TextField("Confirmation Code", text: $confirmationCode)
                        .textInputAutocapitalization(.characters)
                }

                Section("Dates") {
                    DatePicker("Start", selection: $startDate)
                    DatePicker("End", selection: $endDate)
                }

                Section("Location") {
                    TextField("Location", text: $location)
                }

                Section("Notes") {
                    TextEditor(text: $notes)
                        .frame(minHeight: 60)
                }

                Section {
                    Button("Delete Booking", role: .destructive) {
                        bookingStore.deleteBooking(booking)
                        dismiss()
                    }
                }
            }
            .navigationTitle("Edit Booking")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { saveChanges() }
                        .disabled(title.isEmpty)
                        .fontWeight(.semibold)
                }
            }
        }
    }

    private func saveChanges() {
        var updated = booking
        updated.type = type
        updated.title = title
        updated.provider = provider
        updated.confirmationCode = confirmationCode
        updated.startDate = startDate
        updated.endDate = endDate
        updated.location = location
        updated.notes = notes
        bookingStore.updateBooking(updated)
        dismiss()
    }
}
