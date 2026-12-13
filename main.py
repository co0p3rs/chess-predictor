import chess    

class ChessGame:
    def __init__(self):
        self.board = chess.Board()

    def make_move(self, move):
        try:
            self.board.push_san(move)
            return True
        except (chess.InvalidMoveError, chess.IllegalMoveError, chess.AmbiguousMoveError):
            return False

    def get_history(self):
        return self.board.move_stack

    def undo_move(self):
        if self.board.move_stack:
            self.board.pop()
            return True
        else:
            return False
        


game = ChessGame()

print(game.make_move("e9"))
print(game.make_move("e5"))
print(game.make_move("e4"))
print(game.make_move("e5"))
print(game.make_move("Nf3"))
print(game.make_move("Nc6"))

print(game.board)
print(game.get_history())
