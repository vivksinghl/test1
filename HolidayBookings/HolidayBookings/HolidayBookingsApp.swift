import SwiftUI

@main
struct HolidayBookingsApp: App {
    @StateObject private var bookingStore = BookingStore()
    @StateObject private var emailService = EmailService()

    var body: some Scene {
        WindowGroup {
            MainTabView()
                .environmentObject(bookingStore)
                .environmentObject(emailService)
        }
    }
}
