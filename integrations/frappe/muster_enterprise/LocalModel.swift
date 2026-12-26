// Compile on the Mac that runs the site's workers. No network or disk access.
import Foundation
import FoundationModels

struct Request: Decodable {
    let instructions: String
    let prompt: String
    let limit: Int
}

@main struct MusterLocal {
    static func main() async throws {
        let data = FileHandle.standardInput.readDataToEndOfFile()
        let request = try JSONDecoder().decode(Request.self, from: data)
        guard case .available = SystemLanguageModel.default.availability else { exit(2) }
        let session = LanguageModelSession(instructions: request.instructions)
        let result = try await session.respond(to: request.prompt,
            options: GenerationOptions(temperature: 0.2, maximumResponseTokens: request.limit))
        print(result.content)
    }
}
