#1
employees = {"pam": 30,
             "jim": 28}

for name, age in employees.items():
    print(f"{name.capitalize()} is {age} years old.")

#2
if True:
    print("Correctly indented")

#3
print(employees[\"jim\"])  # Using a key from the dictionary to avoid NameError

#4
try:
    num = int("forty-two")
except ValueError:
    print("ValueError: 'forty-two' is not a valid integer.")

#5
def display_name():
    name = "John"  # Assigning the variable before using it
    print(name)

display_name()

#6
try:
    x = 10  # Defining the variable to avoid NameError
    print(x)
except:
    print("An exception occurred")

#7
def convert_to_integer(user_input):  
    try:  
        number = int(user_input)   
        print(f'Result of function: {number}')
    except ValueError:  
        # Handle non-integer input
        print("Error: Invalid input! Please enter a valid integer.")    
   
# Example usage  
convert_to_integer(50.22)
convert_to_integer("abc")  # This will trigger the ValueError